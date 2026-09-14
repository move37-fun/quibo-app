"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { StatementUploadForm } from "@/components/bank-statements/StatementUploadForm";
import { CaptureStep } from "@/components/calculator/steps/CaptureStep";
import {
  DoneStep,
  type SignInLinkState,
} from "@/components/calculator/steps/DoneStep";
import { InputStep } from "@/components/calculator/steps/InputStep";
import { RegionGateStep } from "@/components/calculator/steps/RegionGateStep";
import { ResultStep } from "@/components/calculator/steps/ResultStep";
import { VatGateStep } from "@/components/calculator/steps/VatGateStep";
import { CisStatementUploadForm } from "@/components/cis-documents/CisStatementUploadForm";
import { DeclarationGate } from "@/components/declaration/DeclarationGate";
import { FileHelpIntro } from "@/components/file-help/FileHelpIntro";
import { HmrcBoxGuide } from "@/components/file-help/HmrcBoxGuide";
import {
  LEAVE_PREPARE_RETURN_WARNING,
  PrepareReturnForm,
} from "@/components/file-help/PrepareReturnForm";
import { JourneyRailClient } from "@/components/journey/JourneyRailClient";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ParseProgressList } from "@/components/upload/ParseProgressList";
import { SELF_REPORTED_FILING_OPEN } from "@/config/self-reported-filing";
import {
  annualGrossFromMonthlyNet,
  DEFAULT_TAX_REGION,
  TAX_YEAR,
  type TaxRegion,
} from "@/config/tax-rates";
import type { Trade } from "@/config/trades";
import { track } from "@/lib/analytics/track";
import { type InputValues, inputSchema } from "@/lib/calculator/input-schema";
import {
  estimateFrom,
  type ResumeFigures,
  readResumeState,
  writeResumeState,
} from "@/lib/calculator/resume";
import { useStepUrl } from "@/lib/calculator/use-step-url";
import { parseMoney } from "@/lib/format";
import { getOrCreateFunctionalSessionId } from "@/lib/session";

/* ------------------------------------------------------------------ */
/* Container                                                           */
/* ------------------------------------------------------------------ */

export function Calculator({
  trade,
  expenseRate,
  town,
  paperPostEnabled,
  accountsEnabled,
}: {
  trade: Trade;
  /**
   * Default expense RATE (fraction of total) to use when the user leaves the
   * expenses field blank. Sourced by pSEO pages from `config/trade-rates.ts`
   * behind its sign-off gate; omitted on the standalone trade pages, which keep
   * the engine's own per-trade default. Threaded straight into the engine.
   */
  expenseRate?: number;
  /** Town slug, when this calculator sits on a town variant page — for analytics
   *  attribution only (added to calc_done / lead_captured). */
  town?: string;
  /**
   * Staging-only gate for the paper-post PII flow. Evaluated SERVER-SIDE in page.tsx
   * (readEnv of PAPER_POST_FLOW_ENABLED) and prop-drilled here — never read from client
   * env. Absent/false ⇒ the "prepare my return" CTA and step are not rendered at all.
   */
  paperPostEnabled?: boolean;
  /**
   * Whether self-serve accounts exist. Same server-side-only treatment as
   * `paperPostEnabled` (CUSTOMER_DASHBOARD_ENABLED, read in page.tsx), because a
   * client-read flag would offer a /signup that 404s.
   */
  accountsEnabled?: boolean;
}) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  // The submitted figures are the single source of truth for everything downstream:
  // the estimate is DERIVED from them (below), and they're the only thing written to
  // sessionStorage for resume. null until the first successful calculate.
  const [submitted, setSubmitted] = useState<ResumeFigures | null>(null);
  const [ref, setRef] = useState<string | undefined>(undefined);
  // NO session id is minted here any more. This component mounts on every trade
  // and town page, so a mount-time cookie landed on visitors who had asked for
  // nothing and answered no banner. The analytics id is now resolved per event
  // inside `track()` (and only with consent), and the functional `qb_sid` is
  // minted at capture by CaptureStep. See lib/session.ts.
  //
  // Set once the lead is captured; needed to bind the bank-statement upload step to it.
  const [leadId, setLeadId] = useState<string | null>(null);
  // True once a lead has been captured. Distinct from leadId, which stays null when a
  // capture returns no id (see onCaptured) — the flow still moved past capture, and a
  // restore has to know that.
  const [captured, setCaptured] = useState(false);
  // Whether to paint the in-place acknowledgement instead of CaptureStep. Deliberately
  // NOT persisted, and deliberately distinct from `captured`: `captured` is set on
  // EVERY capture outcome (including one that got a token and is about to navigate
  // away), so gating the acknowledgement on it too would paint "we'll be in touch
  // shortly with a link" for the frames before that navigation actually leaves —
  // telling a subbie who IS getting a link the opposite of what is happening. This
  // flips true only in the no-token fallback, which is the only case that stays on
  // this screen.
  const [showAcknowledgement, setShowAcknowledgement] = useState(false);
  // ⚠️ THE 90-DAY UPLOAD TOKEN IS NO LONGER HELD HERE AT ALL, and that is deliberate.
  //
  // It used to live in state to authenticate the sign-in-link request. Because it is
  // a credential, resume.ts's allow-list correctly refused to persist it — so a reload
  // lost it, and with it the done screen's sign-in button, while the case-progress
  // panel (keyed on the persisted `leadId`) carried on rendering. A healthy-looking
  // screen with the subbie's only route back gone: finding 14.
  //
  // The fix was NOT to persist it. The button is keyed on `leadId` + `accountReady`,
  // both of which already survive a reload, and app/api/upload/sign-in-link resolves
  // the token server-side from the lead. Nothing in the calculator reads the token any
  // more, so it is not stored — a credential that never enters client state cannot
  // leak from it. `CaptureStep` still returns one; we simply do not keep it.

  // Whether provisioning actually created the auth account for this capture, as
  // reported by the capture response. REPORTED, never assumed: provisionCapturedLead
  // never throws, so a GoTrue outage saves the lead, creates no account and still
  // returns 201 — and the done screen may only promise an account when this is true.
  const [accountReady, setAccountReady] = useState(false);
  // Where the on-demand sign-in link has got to. Lives here rather than in DoneStep
  // because the fetch does — the token never leaves this component.
  const [signInLinkState, setSignInLinkState] = useState<SignInLinkState>({
    kind: "idle",
  });
  // Which tax year the subbie says they're claiming for. CAPTURE-ONLY — stored on the
  // lead, never fed into the engine. Defaults to the current signed-off year.
  const [taxYear, setTaxYear] = useState<string>(TAX_YEAR);
  // Which income tax regime the ESTIMATE is computed on. Still feeds the engine —
  // Scotland's income tax is devolved — so it stays in the estimate's dependency
  // list below.
  //
  // ⚠️ NOTHING IN THE CALCULATOR SETS THIS ANY MORE (2026-09-03). The question moved
  // to the SA100 form, so this is DEFAULT_TAX_REGION for every subbie and the
  // estimate is always on rest-of-UK bands — Gabriel's decision, and defensible for
  // an estimate. The setter survives for one caller: the resume restore below, which
  // still rehydrates a region stored by a session from before the question moved.
  // Do not re-point a new question at it without reading the note in InputStep —
  // the reason it moved is that the SA100 is signed and posted, not estimated.
  const [region, setRegion] = useState<TaxRegion>(DEFAULT_TAX_REGION);
  // Which filing routes have already fired filing_route_chosen THIS CALCULATOR SESSION.
  // Task 7b's Back button gave the choice screen its first repeatable path — without
  // this guard, going back and re-choosing the same route (or bouncing to the box list
  // and back) would re-fire it and inflate the only metric this event exists to produce.
  // A Set (not a boolean) because "online" and "post" are independent and either could
  // legitimately fire once each if the subbie explores both before settling on one.
  //
  // Scope is DELIBERATELY the whole session, not one PrepareReturnForm instance — this
  // ref lives on Calculator, so it survives a full exit back to "file_help" and a fresh
  // re-entry through the declaration gate (a brand new, blank PrepareReturnForm). The
  // event counts SUBBIES choosing a route, not button presses or form instances: a
  // subbie who leaves the step, re-confirms the declaration and comes back to pick the
  // same route again is still the same person making the same choice about the same
  // return, so that second choice is deliberately NOT recorded — recording it would
  // inflate the metric exactly as the simpler back-and-forth case would. It resets only
  // when Calculator itself remounts, i.e. a genuinely new subbie session.
  const firedFilingRoutesRef = useRef<Set<"online" | "post">>(new Set());

  // Same once-per-session contract as firedFilingRoutesRef above, for the account
  // prompt on the done screen. "Help me file my return" and Back is a repeatable
  // route back to that screen, and a subbie who bounces through it is still one
  // person shown one offer — counting the second would inflate the denominator of
  // the gate's conversion rate. Resets only when Calculator remounts, i.e. a
  // genuinely new session.
  const accountPromptShownRef = useRef(false);

  // Estimate, DERIVED from the submitted figures rather than held separately. One
  // source of truth means a restored result can't drift from a live one: both go
  // through the same estimateFrom call. The VAT-gate half of `outcome` needs no
  // bound variable — the only places that set `step` to "vat" (onCalculate below,
  // and clampStep's restore path) already gate on `outcome.kind === "vat"` first.
  // `region` MUST stay in the dependency list: it changes the income tax band table,
  // so omitting it would leave a stale figure on screen after the subbie switches
  // region. (taxYear is absent for the opposite reason — it never moves the maths.)
  const outcome = useMemo(
    () =>
      submitted
        ? estimateFrom(submitted, { trade: trade.id, expenseRate, region })
        : ({ kind: "none" } as const),
    [submitted, trade.id, expenseRate, region],
  );
  const estimate = outcome.kind === "estimate" ? outcome.estimate : null;
  // Capital items — CAPTURE ONLY, derived from the submitted figures. They are
  // deliberately NOT inputs to the engine and never move the estimate (see
  // onCalculate); undefined = not entered.
  const assetPurchases = submitted
    ? (parseMoney(submitted.assetPurchases) ?? undefined)
    : undefined;
  const assetDisposals = submitted
    ? (parseMoney(submitted.assetDisposals) ?? undefined)
    : undefined;

  // True while PrepareReturnForm holds typed, unsaved answers. A ref rather than
  // state: it is read inside the popstate handler, and making it state would
  // re-render the whole calculator on the first keystroke of a 20-field form.
  const prepareDirtyRef = useRef(false);
  const setPrepareDirty = useCallback((dirty: boolean) => {
    prepareDirtyRef.current = dirty;
  }, []);

  // Step state lives in the URL (see use-step-url.ts) so a refresh resumes and Back
  // walks the flow. The context is a getter: popstate reads it long after mount.
  const { step, pane, setStep, setPane, restore } = useStepUrl(
    () => ({
      // The union goes straight through — the clamp decides what it supports.
      outcome,
      captured,
      hasLeadId: leadId !== null,
      paperPostEnabled: paperPostEnabled ?? false,
    }),
    // Only "prepare_return" can veto a Back, and only while something is typed.
    // Every other step rebuilds from sessionStorage, so leaving one costs nothing
    // — a confirm there would be a false alarm on a cold funnel. This step is the
    // exception because resume.ts's allow-list forbids storing PII, so its work
    // is genuinely unrecoverable once the form unmounts.
    (from) =>
      from !== "prepare_return" ||
      !prepareDirtyRef.current ||
      window.confirm(LEAVE_PREPARE_RETURN_WARNING),
  );

  // Page identity for the stored state — the town variant is a different page, so a
  // town's figures must not restore onto the canonical trade page.
  const resumeSlug = town ? `${trade.slug}/${town}` : trade.slug;

  // The input form lives here (not in <InputStep>) so the entered figures
  // survive the result → "edit my numbers" round-trip, which unmounts the form.
  const form = useForm<InputValues>({
    resolver: zodResolver(inputSchema),
    defaultValues: {
      monthlyPay: "",
      cis: "",
      materials: "",
      expenses: "",
      assetPurchases: "",
      assetDisposals: "",
    },
  });

  // Capture ?ref= from the URL once on mount (no Suspense boundary needed).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const r = new URLSearchParams(window.location.search).get("ref");
    if (r) setRef(r);
  }, []);

  // Restore the journey after a reload. Runs in an effect, NOT a lazy state
  // initialiser: the server renders this page and can see ?step=, but it can't see
  // sessionStorage, so it can't know whether the step is restorable — rendering
  // anything but "input" server-side would risk a hydration mismatch. The cost is
  // one frame of the input screen, accepted because the widget sits below the fold.
  //
  // Fires NO analytics: events record what a subbie did, not what we re-rendered.
  const restored = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: deliberately a run-once mount effect — the `restored` guard, not the dependency list, is what keeps a later render from re-restoring over the subbie's live state.
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;

    const stored = readResumeState(resumeSlug);
    if (stored) {
      setSubmitted(stored.figures);
      setTaxYear(stored.taxYear);
      // Absent on any session stored before the region question shipped; those were
      // estimated against rest-of-UK, which is exactly what the default restores.
      setRegion(stored.region ?? DEFAULT_TAX_REGION);
      setShowAdvanced(stored.showAdvanced);
      setCaptured(stored.captured);
      // A restored "capture" now clamps to itself rather than "done" (see
      // clampStep), so a captured session that reloads has to paint the
      // acknowledgement, not the blank form — re-showing CaptureStep here would
      // let a second submit create a duplicate lead. Distinct from onCaptured's
      // own no-token fallback below: this only ever runs on a COLD reload, so it
      // can't reintroduce the "flash before navigating away" that
      // showAcknowledgement's own state comment guards against for the live,
      // token-bearing capture.
      if (stored.captured) setShowAcknowledgement(true);
      if (stored.leadId) setLeadId(stored.leadId);
      // Absent on any session stored before the sign-in CTA was made reload-proof;
      // false is the pre-existing behaviour for those, so they lose nothing.
      setAccountReady(stored.accountReady ?? false);
      // So "Edit my numbers" shows what they actually typed, not empty fields.
      form.reset(stored.figures);
    }

    // Built from what we just read, not from render-time state — those setters
    // haven't landed yet. `restore` no-ops when the URL carries no step, and
    // normalises the URL when it carries one we can't honour.
    const rebuilt = stored
      ? estimateFrom(stored.figures, {
          trade: trade.id,
          expenseRate,
          region: stored.region,
        })
      : ({ kind: "none" } as const);
    restore({
      outcome: rebuilt,
      captured: stored?.captured ?? false,
      hasLeadId: Boolean(stored?.leadId),
      paperPostEnabled: paperPostEnabled ?? false,
    });
  }, []);

  // Mirror the resumable slice into sessionStorage. Only the SUBMITTED figures (never
  // live keystrokes) and never any PII — the allow-list lives in resume.ts.
  useEffect(() => {
    if (!submitted) return;
    writeResumeState({
      v: 2,
      slug: resumeSlug,
      figures: submitted,
      taxYear,
      region,
      showAdvanced,
      captured,
      leadId: leadId ?? undefined,
      // A boolean fact about the past, and NOT the token beside it — that stays in
      // memory as a credential. Persisting this is what lets the sign-in CTA survive
      // a reload; the server resolves the token from the leadId instead.
      accountReady,
    });
  }, [
    resumeSlug,
    submitted,
    taxYear,
    region,
    showAdvanced,
    captured,
    leadId,
    accountReady,
  ]);

  function onCalculate(values: InputValues) {
    // The submitted figures drive everything downstream — the derived estimate and
    // the persisted resume state. Capital items are among them and are recorded for
    // the accountant, but NEVER fed to the engine: capital assets have no single tax
    // treatment (AIA in-year / written-down carry-forward / no claim), so the
    // estimate is identical with or without them.
    //
    // Spelled out field-by-field rather than `setSubmitted(values)`: InputValues is
    // only ACCIDENTALLY the same shape as ResumeFigures today (both are six money
    // strings), and a variable is exempt from excess-property checking — tsc would
    // stay green if inputSchema ever grew a non-money field, silently carrying it
    // into sessionStorage. The literal makes that a compile error instead.
    //
    // The literal alone only catches a field ADDED to inputSchema and threaded
    // into the literal above; it says nothing if ResumeFigures itself falls
    // behind. This assertion catches the other direction: it fails to compile
    // unless ResumeFigures covers exactly the same keys as InputValues, so a new
    // input field forces a ResumeFigures update before it can silently feed the
    // live estimate while staying absent from a restored one.
    type _FiguresCoverInputs =
      Record<keyof InputValues, string> extends ResumeFigures
        ? ResumeFigures extends Record<keyof InputValues, string>
          ? true
          : never
        : never;
    const _figuresCoverInputs: _FiguresCoverInputs = true;

    setSubmitted({
      monthlyPay: values.monthlyPay,
      cis: values.cis,
      materials: values.materials,
      expenses: values.expenses,
      assetPurchases: values.assetPurchases,
      assetDisposals: values.assetDisposals,
    });

    // The same call the derived `outcome` memo makes on the next render. Pure and
    // deterministic, so the figures we track and the figures we render can't disagree.
    const result = estimateFrom(values, {
      trade: trade.id,
      expenseRate,
      region,
    });

    if (result.kind === "region") {
      // Region gate: we hold no signed-off band table for where this subbie lives, so
      // we decline rather than estimate on the wrong schedule. Checked before the VAT
      // branch below for the reason given in estimateFrom — the VAT screen offers a
      // human, and for an uncovered region there is nobody to offer.
      //
      // This event is the ONLY trace a gated subbie leaves: they never reach calc_done
      // and no lead row is written, so without it refused demand for a market we have
      // declined would be invisible.
      track("calc_region_gate", {
        product: trade.id,
        source: trade.slug,
        town,
        // Which region was refused — read off the outcome, not the state variable,
        // so it cannot disagree with the decision that produced this screen.
        region: result.region,
        // The DERIVED annual figure, not the month the subbie typed — `total` means
        // the same thing in all three calc events (calc_done reads it off the
        // breakdown), and a month here would silently break every comparison across
        // them. It also has to be annual to be read against the VAT threshold below.
        total: annualGrossFromMonthlyNet(parseMoney(values.monthlyPay) ?? 0),
      });
      setStep("region");
      return;
    }

    if (result.kind === "vat") {
      // VAT gate: at or above the registration threshold the subbie is out of scope
      // for a self-serve estimate. Record the gate hit — this segment never reaches
      // calc_done, so without its own event we'd have no visibility of (likely
      // high-value) VAT-registered subbies.
      track("calc_vat_gate", {
        product: trade.id,
        source: trade.slug,
        town,
        // Annual and derived, as in the region gate above — and here it has to
        // be, because the annual figure IS what the £90k threshold was compared
        // against to produce this screen. Reporting the month would make the
        // event say a VAT-gated subbie earned £3,000.
        total: annualGrossFromMonthlyNet(parseMoney(values.monthlyPay) ?? 0),
      });
      setStep("vat");
      return;
    }

    // Unreachable: inputSchema already rejected a blank, unparseable or non-positive
    // total. Present so the outcome narrows to the estimate branch below.
    if (result.kind === "none") return;

    setStep("result");

    track(
      "calc_done",
      {
        product: trade.id,
        source: trade.slug,
        town,
        total: result.estimate.breakdown.totalPaidBeforeDeductions,
        cisDeducted: result.estimate.breakdown.cisDeducted,
        materials: result.estimate.breakdown.materials,
        expenses: result.estimate.breakdown.expenses,
        low: result.estimate.low,
        central: result.estimate.central,
        high: result.estimate.high,
        noRefundDue: result.estimate.noRefundDue,
        // Whether materials/expenses/CIS were user-entered or defaulted, so a £0
        // materials or trade-average expense is interpretable in analytics.
        expensesWereDefaulted: result.estimate.expensesWereDefaulted,
        cisWasDefaulted: result.estimate.cisWasDefaulted,
        // Which income tax regime produced these figures. Read off the breakdown,
        // not the state variable, so it can never disagree with the maths above.
        region: result.estimate.breakdown.region,
      },
      // Anonymous — no leadId yet; the session id ties this to a later capture.
    );
  }

  /**
   * What the done screen needs in order to draw the sign-in-link CTA at all.
   *
   * ⚠️ PASSED IN, NEVER READ FROM STATE, and that is the whole point of the type.
   * `goToDone` is called from the same handler that calls `setAccountReady` (the
   * capture with no lead id), where reading that state variable would see the
   * PRE-update value and silently decide the opposite way.
   * A required parameter forces every call site to say what it knows at that moment;
   * the upload-step call sites legitimately read state, because theirs was set in an
   * earlier render.
   */
  type SignInOffer = { accountReady: boolean; leadId: string | null };

  /**
   * Whether DoneStep will actually render the sign-in-link button for this offer.
   *
   * Four conditions gate the button in DoneStep: `accountsEnabled`, `accountReady`,
   * `leadId`, and `hasToken === false`. The first three are mirrored here to keep
   * `account_prompt_shown` counting offers that were actually made. The fourth,
   * `hasToken`, is NOT mirrored — it is the result of an async probe
   * (`POST /api/upload/resume-target`) which this container does not hold.
   *
   * No metric skew is reachable today: the only paths that fire `account_prompt_shown`
   * are paths where `hasToken` is false by construction. The in-flow upload steps are
   * only entered when no token was minted (the capture returned a session id), and the
   * token-page flow renders the button only when the token exists and the probe
   * returns it. In both cases, the button is drawn or not drawn consistently.
   *
   * ⚠️ THE THIRD CONDITION USED TO BE THE UPLOAD TOKEN, and swapping it for `leadId`
   * is the fix for finding 14, not a tidy-up. The token is in-memory only — never
   * persisted, because it is a credential — so a reload withdrew the button while
   * `DoneCaseProgress`, keyed on the PERSISTED `leadId`, kept rendering: the screen
   * looked healthy with the subbie's only route back silently gone. `leadId` and
   * `accountReady` both survive a reload now, and the server resolves the token
   * itself from the leadId (app/api/upload/sign-in-link/route.ts).
   */
  function signInCtaDrawn(offer: SignInOffer): boolean {
    // `offer.leadId`, never the state variable — same reason as `accountReady`: the
    // capture call site runs in the handler that set it, where state still holds the
    // PRE-update value.
    return (accountsEnabled ?? false) && offer.accountReady && !!offer.leadId;
  }

  /**
   * Advance to the done screen, recording that the account prompt was shown.
   *
   * EVERY transition into "done" goes through here, and the RESTORE path
   * deliberately does not — that is the whole design. Firing from a render or an
   * effect keyed on `step === "done"` would count a refresh as a fresh prompt,
   * inflating the denominator of the gate's conversion rate; the restore effect's
   * stated contract is that events record what a subbie did, not what we
   * re-rendered.
   *
   * IT FIRES ONLY WHEN THE CTA IS ACTUALLY DRAWN, which is the committed rule rather
   * than a tightening of it. docs/signup-gate-position.md: the event "stays silent
   * when accounts are dark, since recording a 'shown' with no CTA rendered would
   * count visitors as having declined an offer never made." `accountsEnabled` was
   * only ever the IMPLEMENTATION of that principle, back when it was the CTA's single
   * condition; DoneStep now needs a reported account and a live upload token too, so
   * the condition here is `signInCtaDrawn` and not the flag alone.
   *
   * The two ways the CTA goes missing with accounts lit are worth naming, because the
   * second is the one that would have distorted the metric hardest:
   *   • A RELOAD loses the in-memory token (never persisted — it is a credential), so
   *     a subbie who refreshes on the upload step and then skips is offered nothing.
   *   • A PROVISIONING FAILURE leaves `accountReady` false, and that correlates with
   *     exactly the hours it matters: a GoTrue outage would have inflated the `shown`
   *     denominator at the same time as it suppressed real clicks, so the gate's
   *     conversion rate would read worse for two compounding reasons at once.
   */
  function goToDone(offer: SignInOffer) {
    if (signInCtaDrawn(offer) && !accountPromptShownRef.current) {
      accountPromptShownRef.current = true;
      track(
        "account_prompt_shown",
        { product: trade.id, source: trade.slug, town },
        { leadId: leadId ?? undefined },
      );
    }
    setStep("done");
  }

  /**
   * Email a fresh magic link to the address captured moments ago.
   *
   * ON DEMAND, NEVER AT CAPTURE — auth email is capped at 30/hour project-wide and
   * shared with /login, and a link minted at capture would be dead before anyone
   * tapped it (magic links expire in about an hour). See app/api/upload/sign-in-link,
   * which the upload page's NextStepsPanel calls the same way.
   *
   * The LEAD ID is what authenticates this request (the token authenticates the
   * tokenised page's copy of it), so it is posted to our own route and never logged.
   * It only ever causes mail to go to the address already on that lead — no read
   * access — and the route throttles per lead so the shared 30/hour auth-email budget
   * cannot be burned through it. `rate_limited` is checked BEFORE the generic `!ok`
   * branch and kept as its own state: the cap clears itself within the hour, and a
   * generic failure would send someone to support over it.
   *
   * `ok: true` is NOT proof mail was sent — a bogus, expired or revoked token gets
   * the same non-distinguishing `{ ok: true, maskedEmail: null }`, which is why the
   * confirmation renders with nothing to show rather than asserting an address.
   */
  async function sendSignInLink(lead: string) {
    setSignInLinkState({ kind: "sending" });
    try {
      const res = await fetch("/api/upload/sign-in-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // `leadId`, not `token` — the route accepts either, and the token is
        // in-memory only so it is gone after a reload. NextStepsPanel on the
        // tokenised page still posts `token`; both resolve to the same lead and get
        // the same response. See finding 14.
        body: JSON.stringify({ leadId: lead }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: string;
        maskedEmail?: string | null;
      };
      if (json.error === "rate_limited") {
        setSignInLinkState({ kind: "rateLimited" });
        return;
      }
      if (!json.ok) {
        setSignInLinkState({ kind: "error" });
        return;
      }
      setSignInLinkState({
        kind: "sent",
        maskedEmail: json.maskedEmail ?? null,
      });
    } catch {
      setSignInLinkState({ kind: "error" });
    }
  }

  return (
    <Card className="gap-0 rounded-3xl p-5 shadow-xl shadow-black/10 sm:p-6">
      {/* THE WHOLE JOURNEY, FROM THE FIRST SCREEN. Gabriel, 11 Sep 2026: a train
          station map, so a subbie can see how close they are and the job looks less
          daunting. It starts on the input step deliberately, before any engagement,
          because the reassurance only works if the shape is visible before they
          commit.

          `positionFromStep` returns null on the `vat` and `region` gates, so
          PRE-CAPTURE the rail draws nothing there: those are dead ends, not stops
          on the line, and a rail promising more would contradict the screen. Once a
          lead exists the artefacts still place them, so the rail DOES draw on those
          screens for a returning subbie, showing where their case stands rather
          than where this gate is.

          Summary before detail: `ParseProgressList` renders below this on the two
          upload steps, matching /upload/[token]'s order.

          The rail owns its own bottom margin, because it is the only thing that
          knows whether it drew anything at all. */}
      <JourneyRailClient
        leadId={leadId ?? null}
        step={step}
        // The rail describes the SIX-STATION JOURNEY, not this file's own filing
        // branch, and those are different things: the declaration and
        // prepare_return blocks below are gated on SELF_REPORTED_FILING_OPEN,
        // which is false, so no conjunct copied from them belongs here. The
        // subbie still reaches a prepared return, through the token and dashboard
        // route instead. Narrowing this to the calculator's dark branch drew FIVE
        // stations here and SIX on /upload/[token] moments later, growing the map
        // a stop mid-journey on a feature whose whole purpose is showing how close
        // you are.
        formReachable={paperPostEnabled ?? false}
      />

      {step === "input" && (
        <InputStep
          form={form}
          onSubmit={onCalculate}
          showAdvanced={showAdvanced}
          setShowAdvanced={setShowAdvanced}
          trade={trade}
        />
      )}

      {step === "result" && estimate && (
        <ResultStep
          estimate={estimate}
          trade={trade}
          taxYear={taxYear}
          assetsEntered={
            assetPurchases !== undefined || assetDisposals !== undefined
          }
          monthlyPay={submitted?.monthlyPay ?? ""}
          // "Edit my numbers" is now the ONLY door to the optional refinement
          // figures — the input step stopped offering a toggle of its own, so that
          // a subbie arriving from an ad meets one question. Opening them here is
          // what makes the five fields reachable at all; drop the setShowAdvanced
          // and they become dead code.
          onEdit={() => {
            setShowAdvanced(true);
            setStep("input");
          }}
          onWantExact={() => setStep("capture")}
        />
      )}

      {step === "vat" && <VatGateStep onEdit={() => setStep("input")} />}

      {step === "region" && <RegionGateStep onEdit={() => setStep("input")} />}

      {step === "capture" &&
        (showAcknowledgement ? (
          // Reached only via the fallback below (no token minted): the lead is
          // saved, the form must not reappear (a second submit would create a
          // second lead), and there is nowhere else left to send this subbie.
          <CaptureAcknowledgement />
        ) : (
          <CaptureStep
            trade={trade}
            town={town}
            refValue={ref}
            taxYear={taxYear}
            region={region}
            // Capture-only capital items, remembered from the input step (undefined
            // if not entered) — sent with the lead, never used in the estimate.
            assetPurchases={assetPurchases}
            assetDisposals={assetDisposals}
            onBack={() => setStep("result")}
            onCaptured={({ leadId: id, account, token }) => {
              // `captured` is what a restore reads: the flow moved past capture even
              // when no id came back.
              setCaptured(true);
              setLeadId(id || null);
              // The capture also returns the upload token; it is deliberately NOT
              // destructured or kept — see the note where its state used to live. The
              // flag is what the done screen is allowed to promise, and unlike the token
              // it IS persisted (a boolean, no credential), so the sign-in offer
              // survives a reload.
              setAccountReady(account);
              // ⛔ A DOCUMENT NAVIGATION, NEVER router.push OR <Link>.
              //
              // `fbevents.js` has no uninstall API, so once it is resident it survives a
              // SOFT navigation — and Meta's automatic collection would then transmit the
              // URL of the page it was carried to. That URL IS the credential here. A
              // document navigation discards the page and the pixel with it, which is the
              // only reason the consent gate on /upload (finding 15) actually holds.
              // test/no-soft-nav-into-internal-routes.test.ts guards the <Link> form of
              // this mistake; Calculator.test.tsx guards this imperative one.
              //
              // The token is USED here and still never STORED: it goes straight into the
              // navigation and never enters component state (finding 14's rule).
              if (id && token) {
                // REPLACE, NOT ASSIGN. assign pushed the token page on top of the
                // calculator, so Back returned into the post-capture flow with the
                // token gone (it is memory-only) and stranded the subbie on an ending
                // with no route onward. Replacing the capture entry means Back leaves
                // the flow to the estimate screen instead. Still a document
                // navigation: fbevents.js has no uninstall API, and this URL IS the
                // credential.
                window.location.replace(`/upload/${token}`);
                return;
              }
              // FALLBACK — a real state, not a hypothetical. `provisionCapturedLead` is
              // best-effort and never throws, so a capture can return a lead id and no
              // token (a GoTrue outage, a mint failure).
              //
              // NO STEP CHANGE. The lead is saved, so there is nothing more to ask and
              // nothing to move to: the post-capture steps are gone, and the token page
              // is unreachable without the token this branch did not get. Staying on
              // "capture" and swapping the form for an acknowledgement is the honest
              // ending. `captured` (persisted, set above) is what tells a restore the
              // flow already moved past capture; the acknowledgement itself is painted
              // by `showAcknowledgement`, set here rather than above so it stays false
              // on the token branch that navigates away instead.
              setShowAcknowledgement(true);
            }}
          />
        ))}

      {/* WHAT WE ALREADY HOLD, ABOVE BOTH UPLOAD FORMS.
          The forms keep their "received" acknowledgement in component state, so the
          browser's Back gesture remounts them blank: James, 11 Sep 2026, uploaded
          his documents and came back to a screen with no sign they had arrived. The
          answer has to come from the server, and this is the same rail the done
          screen and /upload/[token] already show.

          ⛔ `leadId`, NEVER A TOKEN. The token is a credential that resume.ts
          deliberately keeps out of sessionStorage, so it does not survive a reload;
          the lead id does, which is the whole reason the route accepts it.

          It renders nothing until it has something true to say, so a subbie who has
          uploaded nothing yet sees the form alone, exactly as before. */}
      {(step === "cis" || step === "upload") && leadId && (
        <div className="mb-8">
          <ParseProgressList leadId={leadId} />
        </div>
      )}

      {step === "cis" && leadId && (
        <CisStatementUploadForm
          ownership={{
            kind: "session",
            leadId,
            // Read from the cookie, not from state: this step is reachable by a
            // RESTORE after a reload, and resume persists `leadId` but not the session
            // id, so state would be empty on that path. Capture already minted it.
            sessionId: getOrCreateFunctionalSessionId(),
          }}
          // Rich's order — CIS statements, then bank statements.
          onDone={() => setStep("upload")}
          onSkip={() => setStep("upload")}
        />
      )}

      {step === "upload" && leadId && (
        <StatementUploadForm
          // In-calculator upload: the browser holds both halves of the session proof.
          // The tokenised upload page passes the other member of this union instead.
          //
          // Read from the cookie rather than from state: this step is reachable
          // by a RESTORE after a reload, and resume persists `leadId` but not the
          // session id, so state would be empty on that path. Capture already
          // minted it, so this is a plain read — and if it somehow isn't there,
          // minting is still right, because the upload is the very service the
          // cookie exists for.
          ownership={{
            kind: "session",
            leadId,
            sessionId: getOrCreateFunctionalSessionId(),
          }}
          // Both paths end the concierge flow at the "done" screen; capture with no
          // leadId already skipped straight to "done" (see onCaptured), so this
          // block only renders with a lead.
          // Wrapped rather than passed by reference so the offer is explicit — and
          // so a future argument from StatementUploadForm can never be read as one.
          onDone={() => goToDone({ accountReady, leadId })}
          onSkip={() => goToDone({ accountReady, leadId })}
        />
      )}

      {step === "done" && (
        <DoneStep
          // ONLY WITH A LEAD TO ASK ABOUT. A capture that returned no id skips
          // straight to this screen (see onCaptured), and there is nothing to read a
          // stage from — so no panel at all, rather than one that says we are
          // waiting for documents.
          //
          // `leadId` SURVIVES A RELOAD WHERE `uploadToken` DOES NOT: resume.ts
          // persists the id and deliberately excludes the token as a credential.
          // ⚠️ That asymmetry USED TO SPLIT THIS SCREEN IN TWO — the panel keyed on
          // the id, the sign-in button on the token, so "a refresh loses the button
          // and keeps the progress". Finding 14 closed that: both are keyed on the
          // id now, and BOTH SURFACES BELOW ARE TOO.
          //
          // THE COARSE POSITION NOW LIVES AT THE TOP OF THE CARD, as the
          // `JourneyRailClient` rail — this node is the PER-FILE DETAIL alone.
          // `DoneCaseProgress`, which used to sit above `ParseProgressList` here,
          // is retired: the rail replaced it everywhere the coarse stage was shown.
          //
          // Returns null on failure, so a lead with no readable batch draws no
          // panel rather than a gap.
          progress={
            leadId ? (
              <div className="space-y-4">
                <ParseProgressList leadId={leadId} />
              </div>
            ) : undefined
          }
          // Task 6: lets DoneStep probe /api/upload/resume-target itself and
          // draw the "pick up where you left off" form when the token this
          // capture minted is still live — the real route back into the
          // tokenised journey after a back-arrow drop-out.
          leadId={leadId}
          accountsEnabled={accountsEnabled ?? false}
          // What provisioning reported for this capture — false after a reload,
          // which is honest: the response is gone and no account can be named.
          accountReady={accountReady}
          signInLinkState={signInLinkState}
          // WITHHELD WITHOUT A TOKEN, which is what makes DoneStep draw no button.
          // The token authenticates the route, so a handler without one could only
          // fail — and it is never persisted, so a reload lands here.
          // Keyed on `leadId`, NOT `uploadToken` — the fix for finding 14. Both
          // survive a reload now (leadId via resume.ts, accountReady beside it),
          // where the token does not, so the button no longer disappears from a
          // refreshed done screen that still shows the case progress. Must keep
          // matching `signInCtaDrawn` above or `account_prompt_shown` stops counting
          // offers that were actually made.
          onSendSignInLink={
            leadId && accountReady
              ? () => void sendSignInLink(leadId)
              : undefined
          }
          // Fired here, not in DoneStep: that file may not call track(), and the
          // payload needs trade/town it never receives — the same reason
          // file_help_opened and prepared_return_opened are fired from this
          // component.
          //
          // NO GUARD IS NEEDED HERE, because DoneStep only calls this on a FIRST
          // press: `sent` replaces the button, `sending` disables it, and
          // `rateLimited`/`error` keep it but no longer report, since their copy
          // asks the subbie to try again. So a rate-limited hour cannot push this
          // numerator past the once-per-session `account_prompt_shown` it is read
          // against. No ref is needed on top of that: within one calculator session
          // the button is unreachable once `sent`, and a RELOAD loses the upload
          // token, so the CTA is not drawn at all — which is also why `shown` stays
          // silent there. The guard's whole practical effect is the retry.
          onAccountPrompt={() => {
            track(
              "account_prompt_clicked",
              { product: trade.id, source: trade.slug, town },
              { leadId: leadId ?? undefined },
            );
          }}
          onFileHelp={() => {
            // Fire from here (not FileHelpIntro): the payload needs trade/town, which the
            // intro component doesn't receive. Mirrors the calc_vat_gate transition —
            // track, then advance. leadId is string | null in state; coalesce for context.
            track(
              "file_help_opened",
              { product: trade.id, source: trade.slug, town },
              { leadId: leadId ?? undefined },
            );
            setStep("file_help");
          }}
        />
      )}

      {step === "file_help" && (
        <FileHelpIntro
          // leadId may be null (a capture with no id skips straight to "done"); the shell
          // doesn't read it yet, so "" satisfies the string prop until collection is built.
          leadId={leadId ?? ""}
          // Through goToDone like every other door into "done", so the
          // once-per-session guard sees this route too. Coming back from file-help
          // is a REPEAT view of the prompt, so it records nothing — but it must go
          // through the one function, or "every transition" stops being true.
          // State is safe to read here: it was set in an earlier render, not beside
          // this call (unlike the capture branch above).
          onDone={() => goToDone({ accountReady, leadId })}
          onShowBoxGuide={() => {
            // Plain internal event — mirror file_help_opened: trade/town only, NEVER a
            // monetary/tax figure (that's why it's fired here, not in the child).
            track(
              "hmrc_box_guide_opened",
              { product: trade.id, source: trade.slug, town },
              { leadId: leadId ?? undefined },
            );
            setStep("box_guide");
          }}
          // Route into the DOCUMENT journey — what the "prepare my return" CTA became
          // when the self-reported branch closed (finding 13). No estimate precondition,
          // because the whole point is that the figures come from statements rather than
          // from anything already in state. Sends them to the bank-statement step, which
          // is repeatable, so a subbie who already uploaded can land here again harmlessly.
          //
          // ⚠️ REQUIRES A LEAD, unlike the CTA it replaced. `{step === "upload" && leadId}`
          // renders NOTHING without one, and file_help IS reachable with a null leadId —
          // onCaptured sends a capture with no id straight to "done", from which this
          // screen is one click away. Offering it there would land the subbie on a blank
          // screen. clampStep makes the same call for the same reason: a ?step=upload
          // token with no lead floors to "done".
          onSendStatements={
            SELF_REPORTED_FILING_OPEN || !leadId
              ? undefined
              : () => {
                  // Bare internal event — trade/town only, NEVER a monetary/tax figure.
                  track(
                    "file_help_send_statements",
                    { product: trade.id, source: trade.slug, town },
                    { leadId: leadId ?? undefined },
                  );
                  setStep("upload");
                }
          }
          // The prepare-return CTA (leads to a choice of filing route, post or online) is
          // offered ONLY when the flow is enabled AND we hold real expenses: the generator
          // needs the subbie's actual total expenses, and Aaron's rule forbids the
          // trade-average default feeding a filing return (see config/hmrc-boxes.ts /
          // deriveSa103sValues). Undefined otherwise, so the CTA stays dark.
          //
          // ⛔ AND undefined for EVERYONE today: SELF_REPORTED_FILING_OPEN is false, so
          // this whole branch is dark and `onSendStatements` above carries the offer.
          // Do not re-open it by deleting that conjunct without reading BOTH finding 7
          // and finding 13 — they pull in opposite directions.
          onPrepareReturn={
            SELF_REPORTED_FILING_OPEN &&
            paperPostEnabled &&
            estimate &&
            !estimate.expensesWereDefaulted
              ? () => {
                  // Bare internal event — trade/town only, NEVER a monetary/tax/personal figure.
                  track(
                    "prepared_return_opened",
                    { product: trade.id, source: trade.slug, town },
                    { leadId: leadId ?? undefined },
                  );
                  // Route via the declaration gate FIRST — the return can't be prepared until
                  // the four statements are confirmed (DeclarationGate → then "prepare_return").
                  setStep("declaration");
                }
              : undefined
          }
        />
      )}

      {/* Declaration gate — shown BEFORE the prepare-return PII step. The subbie must confirm
          the four fixed statements (config/declaration.ts) before we prepare anything. Reuses
          DeclarationGate unmodified: it records the confirmation via /api/return-declaration,
          then onConfirmed advances to "prepare_return". Same triple-guard as that step so it's
          unreachable in production. Copy is overridden to "prepare" (not "submit") framing —
          Quibo prepares, the subbie files. */}
      {step === "declaration" &&
        paperPostEnabled &&
        estimate &&
        !estimate.expensesWereDefaulted && (
          <>
            <DeclarationGate
              framed={false}
              heading="Before we prepare your return"
              intro="Please confirm each of these. All four are required before we prepare your return."
              ctaLabel="Confirm and continue"
              leadId={leadId ?? undefined}
              product={trade.id}
              source={trade.slug}
              onConfirmed={() => setStep("prepare_return")}
            />
            <Button
              type="button"
              variant="subtle-link"
              onClick={() => setStep("file_help")}
              className="w-full mt-3"
            >
              Back
            </Button>
          </>
        )}

      {/* Prepare-return PII step — collects the SA100 details, then ends in a choice of filing
          route (post the printed SA100+SA103S, or a box-by-box online handover; both come from
          the same prepareSa103sReturn call). Triple-guarded (gate prop + non-null estimate + real
          expenses) so it is unreachable in production even if the step were forced: the CTA that
          sets it is dark, and this block renders nothing when paperPostEnabled is off. Figures
          are derived from the estimate the SAME way the box guide does — total allowable expenses
          folded into one figure as turnover − net profit (valid only because expenses weren't
          defaulted). */}
      {step === "prepare_return" &&
        paperPostEnabled &&
        estimate &&
        !estimate.expensesWereDefaulted && (
          <PrepareReturnForm
            figures={{
              turnover: estimate.breakdown.totalPaidBeforeDeductions,
              totalAllowableExpenses:
                estimate.breakdown.totalPaidBeforeDeductions -
                estimate.breakdown.profit,
              cisDeducted: estimate.breakdown.cisDeducted,
              // The estimate has no vehicle, method or acquisition question —
              // a real nil, not a stand-in for a figure we hold.
              capitalAllowances: 0,
              zeroEmissionCarAllowance: 0,
              otherBusinessIncome: 0,
            }}
            taxYear={taxYear}
            // Carried ONLY so a TR2 refusal can be attributed to this lead — a
            // return we cannot prepare is a qualified lead, not a dead end.
            // Null when they reached here without capturing, which is allowed.
            leadId={leadId ?? undefined}
            // NO region prop, deliberately, since 2026-09-03. This used to read the
            // estimate's breakdown so the return matched the bands on screen — sound
            // while the subbie CHOSE the region, but that question is gone from this
            // form, so the breakdown now says rest-of-UK for everyone. Passing it
            // would put a band table nobody confirmed onto a return they sign and
            // post. Omitting it makes PrepareReturnForm ask. The DASHBOARD route
            // still passes a region — there it is evidence-backed and re-asking
            // would let a customer contradict the figures they authorised.
            // Default for SA103S box 1 "Description of business". `trade.name` is lower-case
            // by contract, so capitalise it for the form; the field stays editable because the
            // generic "other" trade would otherwise describe everyone as "Subcontractor".
            businessDescription={
              trade.name.charAt(0).toUpperCase() + trade.name.slice(1)
            }
            onBack={() => setStep("file_help")}
            // The step's three screens each get their own history entry, so the
            // browser's Back walks them instead of unmounting the form (see
            // PREPARE_PANES). Owned here because this component owns the URL.
            pane={pane}
            onPane={setPane}
            // Feeds the popstate veto above. `useCallback` so the form's reporting
            // effect doesn't re-run on every parent render.
            onDirtyChange={setPrepareDirty}
            // Fired HERE, not in the form: the payload needs trade/town, which the form
            // doesn't receive — the same reason file_help_opened and prepared_return_opened
            // are fired from this component. The form reports only which route was picked.
            // Guarded so each route reports at most once per CALCULATOR SESSION, not per
            // PrepareReturnForm instance (see firedFilingRoutesRef above for why) — the
            // child fires again on every choice, including a repeat one after Back or a
            // full exit-and-return. "post" fires on the subbie's CLICK, before the PDF
            // request resolves, so this measures intent to file that way, not a delivered
            // file.
            onRouteChosen={(route) => {
              if (firedFilingRoutesRef.current.has(route)) return;
              firedFilingRoutesRef.current.add(route);
              track(
                "filing_route_chosen",
                { product: trade.id, source: trade.slug, town, route },
                { leadId: leadId ?? undefined },
              );
            }}
          />
        )}

      {/* Guard on non-null estimate (same as "result"). The only way in is the
          box-guide CTA on "file_help", reachable only after "result" set the estimate,
          so a null here can't normally occur; the guard just means we render nothing
          rather than crash if it somehow does. */}
      {step === "box_guide" && estimate && (
        <HmrcBoxGuide
          estimate={estimate}
          taxYear={taxYear}
          onBack={() => setStep("file_help")}
        />
      )}
    </Card>
  );
}

/** The ending for a capture that saved a lead but could not mint an upload link. */
function CaptureAcknowledgement() {
  return (
    <Card className="p-6">
      <h2 className="text-xl font-semibold">We have got your details</h2>
      <p className="mt-2 text-muted-foreground">
        Thanks. We will be in touch shortly with a link to send us your
        documents. There is nothing else you need to do right now.
      </p>
    </Card>
  );
}
