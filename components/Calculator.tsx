"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { CaptureStep } from "@/components/calculator/steps/CaptureStep";
import { InputStep } from "@/components/calculator/steps/InputStep";
import { RegionGateStep } from "@/components/calculator/steps/RegionGateStep";
import { ResultStep } from "@/components/calculator/steps/ResultStep";
import { VatGateStep } from "@/components/calculator/steps/VatGateStep";
import { JourneyRailClient } from "@/components/journey/JourneyRailClient";
import { Card } from "@/components/ui/card";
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

/* ------------------------------------------------------------------ */
/* Container                                                           */
/* ------------------------------------------------------------------ */

export function Calculator({
  trade,
  expenseRate,
  town,
  paperPostEnabled,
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
   * env. Still feeds the journey rail's `formReachable` below even though the calculator
   * itself no longer renders anything behind this gate; the prepared-return step it used
   * to unlock lives on the dashboard and the upload-token page now.
   */
  paperPostEnabled?: boolean;
  /**
   * Whether self-serve accounts exist. NOT read by the calculator any more — the
   * sign-in-link CTA this gated was removed with the rest of the post-capture UI —
   * but still accepted here (rather than removed from the type) because page.tsx
   * passes it and JSX prop checking would otherwise reject that call site.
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
  // ⛔ THERE IS NO `captured` STATE ANY MORE, AND REINTRODUCING ONE WOULD BRING
  // BACK A DEAD END. It meant "a lead was captured in this session", was persisted,
  // and was read on restore to paint the acknowledgement instead of the form. Its
  // stated job was to stop a refresh creating a second lead; web capture's dedupe
  // (15 Sep 2026) took that job, and what remained was a screen telling a subbie
  // whose capture HAD minted a token that a link was coming, with no link on it and
  // nothing to press. A reload now lands on the form, which is the recovery path:
  // see the note on `captured` in lib/calculator/resume.ts.
  //
  // Whether to paint the in-place acknowledgement instead of CaptureStep. Deliberately
  // NOT persisted: it describes ONE submission in this mount, never a durable fact
  // about the session. It flips true ONLY in the no-token fallback, which is the only
  // outcome that stays on this screen: a capture that got a token is about to navigate
  // away, and painting "we'll be in touch shortly with a link" over those frames would
  // tell a subbie who IS getting a link the opposite of what is happening.
  //
  // ⚠️ It used to read "EVERY capture outcome", which the returning branch made false:
  // that one creates no lead and deliberately stores nothing. See `returning` below.
  // The restore effect used to set it too, which is the dead end described above.
  const [showAcknowledgement, setShowAcknowledgement] = useState(false);
  // Set only when the capture recognised an address ALREADY ON FILE: no lead was
  // created, no token reached the browser, and the journey link went by SMS to the
  // number we already hold. `null` means "this was an ordinary capture"; the object's
  // own `maskedMobile` is null when the lead has no mobile, which is a different
  // fact and gets different wording.
  //
  // ⚠️ DELIBERATELY NOT PERSISTED, AND THE MASK MUST NOT BE. resume.ts's allow-list
  // carries no PII and a masked mobile is still personal data. A cold reload lands
  // back on the capture FORM: a returning subbie already has their SMS and can simply
  // leave, while someone who mistyped a stranger's address can correct it. Do not
  // "fix" either half by adding the mask to the allow-list or by persisting this
  // state. Every capture outcome now restores to the form, so this branch is no
  // longer the exception it once was.
  const [returning, setReturning] = useState<{
    maskedMobile: string | null;
  } | null>(null);
  // The 90-day upload token is never held in state: `onCaptured` uses it once, for
  // the document navigation to /upload/[token], and nothing else in the calculator
  // reads it — the sign-in-link CTA this token used to authenticate was removed
  // with the rest of the post-capture UI, so there is no remaining reason to keep
  // it. `CaptureStep` still returns one; we simply do not store it.
  //
  // Whether provisioning created an auth account for this capture (reported by
  // `onCaptured`) is, likewise, no longer held anywhere here: the sign-in CTA it
  // used to gate is gone, and resume storage no longer carries it either.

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
  // Keep entered advanced figures distinct from the engine's defaulted figures.
  const cisDeducted = submitted
    ? (parseMoney(submitted.cis) ?? undefined)
    : undefined;
  const materials = submitted
    ? (parseMoney(submitted.materials) ?? undefined)
    : undefined;
  const expenses = submitted
    ? (parseMoney(submitted.expenses) ?? undefined)
    : undefined;

  // Step state lives in the URL (see use-step-url.ts) so a refresh resumes and Back
  // walks the flow. The context is a getter: popstate reads it long after mount.
  // ResumeContext is now just `{ outcome }` — everything past "capture" lives
  // behind the upload token, so clampStep no longer needs `captured`, `hasLeadId`
  // or `paperPostEnabled` to decide what a restored session can show.
  const { step, setStep, restore } = useStepUrl(() => ({ outcome }));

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
      // ⛔ A COLD RELOAD RESTORES THE CAPTURE FORM, EVEN AFTER A CAPTURE. It used
      // to read `stored.captured` here and paint the acknowledgement instead, to
      // stop a refresh creating a second lead. Two things ended that:
      //
      //  1. Web capture DEDUPLICATES (15 Sep 2026). Re-submitting an address on
      //     file inserts nothing, re-enters the returning branch, and the
      //     ten-minute throttle stops even a second SMS. There is no duplicate
      //     left to guard against.
      //  2. The screen it chose was WRONG. `CaptureAcknowledgement` says "we will
      //     be in touch shortly with a link", which is the no-token fallback's
      //     wording. A capture that HAD minted a token restored to it too, so a
      //     subbie already holding their link was told one was coming, on a screen
      //     with no link, no back and no way to ask again. A dead end.
      //
      // The form is the RECOVERY path, not a regression: submitting the same
      // address again answers "we have sent your link to the mobile ending ...".
      // That is exactly why the returning branch stores nothing (see `returning`),
      // and this now matches it. Do not "fix" a reload by remembering the capture.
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
    restore({ outcome: rebuilt });
  }, []);

  // Mirror the resumable slice into sessionStorage. Only the SUBMITTED figures (never
  // live keystrokes) and never any PII — the allow-list lives in resume.ts. No lead
  // handle is written here any more (v3): the calculator ends at capture, so nothing
  // downstream of it runs in this browser and there is no id left to round-trip.
  useEffect(() => {
    if (!submitted) return;
    writeResumeState({
      v: 3,
      slug: resumeSlug,
      figures: submitted,
      taxYear,
      region,
      showAdvanced,
    });
  }, [resumeSlug, submitted, taxYear, region, showAdvanced]);

  // Drop the returning acknowledgement on the way OUT of the capture step, so
  // re-entering capture always shows the form.
  //
  // It describes ONE submission, not a durable state of the session. Left set, it
  // turned a mistyped address into a dead end by a second door: press Back to the
  // estimate,
  // click "Want your exact figure?" again, and the screen says "You have already
  // started" with no form to correct, for the rest of the page view. That is the same
  // trap not persisting it was meant to remove, so it is cleared here rather than at
  // that one call site: keyed on `step`, it also covers the browser Back/Forward pair,
  // which moves the step by popstate without going through `setStep` at all.
  useEffect(() => {
    if (step !== "capture") setReturning(null);
  }, [step]);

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

  return (
    <Card className="gap-0 rounded-3xl p-5 shadow-xl shadow-black/10 sm:p-6">
      {/* THE WHOLE JOURNEY, FROM THE FIRST SCREEN. Gabriel, 11 Sep 2026: a train
          station map, so a subbie can see how close they are and the job looks less
          daunting. It starts on the input step deliberately, before any engagement,
          because the reassurance only works if the shape is visible before they
          commit.

          `positionFromStep` returns null on the `vat` and `region` gates, so the
          rail draws nothing there: those are dead ends, not stops on the line, and
          a rail promising more would contradict the screen.

          The rail takes no lead id: the calculator itself never reaches past
          capture any more — every screen that used to come after it (CIS and
          bank-statement upload, the questions, the prepared return) lives behind
          the upload token instead, on /upload/[token]. There is no lead to place
          before capture, and once one exists the subbie has already left this page.

          The rail owns its own bottom margin, because it is the only thing that
          knows whether it drew anything at all. */}
      <JourneyRailClient
        step={step}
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
        (returning ? (
          // An address already on file: the ending for a recognised subbie, and a
          // LIVE-ONLY one. It shows for the rest of this page view and nothing
          // persists it, so a reload deliberately returns to the capture form below
          // rather than to either acknowledgement, precisely so that a mistyped
          // address can be corrected.
          <ReturningAcknowledgement maskedMobile={returning.maskedMobile} />
        ) : showAcknowledgement ? (
          // Reached ONE way: the tokenless-capture fallback below, live in this
          // mount. That subbie's lead is saved but no link was minted, so there is
          // genuinely nowhere else to send them and the form must not reappear.
          //
          // ⚠️ It used to be reached a second way, from the cold-reload restore
          // effect, which repainted this after a refresh for ANY captured session.
          // That put a subbie who HAD been given a link on a screen promising one,
          // with no way forward. The restore now returns them to the form instead.
          <CaptureAcknowledgement />
        ) : (
          <CaptureStep
            trade={trade}
            town={town}
            refValue={ref}
            taxYear={taxYear}
            region={region}
            // The same figure ResultStep displays — the estimate's own source of
            // truth (see the monthlyPay="" fallback below it, mirrored here).
            monthlyPay={submitted?.monthlyPay ?? ""}
            cisDeducted={cisDeducted}
            materials={materials}
            expenses={expenses}
            // Capture-only capital items, remembered from the input step (undefined
            // if not entered) — sent with the lead, never used in the estimate.
            assetPurchases={assetPurchases}
            assetDisposals={assetDisposals}
            onBack={() => setStep("result")}
            onCaptured={(outcome) => {
              // AN ADDRESS ALREADY ON FILE. No lead, no token, nowhere to navigate:
              // the link went by SMS server-side, so the only thing left to do is say
              // where it went. Handled first because there is no token here by
              // construction, and the outcome union makes reading one a compile error
              // rather than an empty string.
              //
              // ⛔ RECORDS NOTHING DURABLE, AND MUST NOT. This branch reached that
              // conclusion first, and it has since been applied to the whole step:
              // the persisted `captured` flag existed to stop a refresh producing a
              // SECOND LEAD, which it had to do "while /api/leads still has no
              // dedupe" (Stage 1). That dedupe shipped, so no lead is created here,
              // a re-submission of the same address re-enters this same branch, and
              // the ten-minute throttle means not even a second SMS goes out. The
              // flag bought nothing and cost a great deal: persisted, the restore
              // effect turned it into the generic acknowledgement, parking a subbie
              // who mistyped a STRANGER'S address permanently in that browser, told
              // they already have a claim they never made. Recording nothing means a
              // reload returns them to the form, where a genuine returner can simply
              // leave (they have their SMS) and a mistyper can correct the address.
              if (outcome.returning) {
                setReturning({ maskedMobile: outcome.maskedMobile });
                return;
              }
              const { leadId: id, token } = outcome;
              // Nothing is recorded about having captured. The id is used only below,
              // to decide which branch to take, and is never held in state or storage:
              // it was the credential that let the token-free journey exist. `account`
              // is no longer read at all (the sign-in CTA it used to gate is gone, and
              // resume storage no longer round-trips it).
              //
              // ⛔ This used to `setCaptured(true)`, persisted, so a later reload
              // painted the acknowledgement. That made a dead end for the subbie who
              // took the happy path: see the restore effect above.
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
              // ending. Set here rather than above so it stays false on the token
              // branch, which navigates away instead. Nothing persists it, so a later
              // reload returns even this subbie to the form, where re-submitting the
              // same address re-enters the returning branch and tells them where
              // their link went.
              setShowAcknowledgement(true);
            }}
          />
        ))}
    </Card>
  );
}

/**
 * The ending for an address ALREADY ON FILE (Stage 2). No lead was created and no
 * token reached the browser: /api/leads texted the journey link to the number we
 * already hold, so all this screen can do is tell the right person where to look.
 *
 * ⚠️ SHOW THE MASK ONCE, HERE. The capture route is unauthenticated, so anyone who
 * guesses an address on file learns these three digits; that is the spec'd shape and
 * is bounded by a per-lead throttle, but it must not be amplified. Keep it out of the
 * heading, out of any `title` attribute, out of every analytics payload and out of
 * every URL.
 */
function ReturningAcknowledgement({
  maskedMobile,
}: {
  /** Server-masked, e.g. `•••123`; null when the lead has no mobile on file. */
  maskedMobile: string | null;
}) {
  // The sentence supplies its own wording ("ending"), so the server's bullets would
  // read as part of the number. Stripping every non-digit rather than a fixed prefix
  // keeps this correct if the mask's shape ever changes, and yields "" for a null or
  // digitless mask, which selects the fallback below.
  const lastDigits = maskedMobile?.replace(/\D/g, "") ?? "";
  return (
    <Card className="p-6">
      <h2 className="text-xl font-semibold">You have already started</h2>
      {/* ⛔ A NULL MASK MEANS NOTHING WAS SENT, SO DO NOT SAY IT WAS.
          `sendReturnLink` returns `{ sent: false, maskedMobile: null }` from its
          "nothing we can text" branch, which covers a lead with no mobile and one
          whose stored free-text number cannot be normalised to E.164. This screen
          used to answer that with "We have sent your link to the mobile we have on
          file", which asserts both a send that was declined and a number we do not
          hold, to someone who would then wait for a text that was never going to
          arrive. The mask is already null-or-present in the response, so wording
          the two cases differently discloses nothing new. */}
      <p className="mt-2 text-muted-foreground">
        {lastDigits
          ? `We have sent your link to the mobile ending ${lastDigits}.`
          : "We do not have a mobile number we can text, so we have not been able to send your link."}
      </p>
      {/* NEVER TERMINAL. Even when the text did go, it can fail after we hand it to
          Twilio, and BASE_URL being unset sends nothing while still returning a
          mask. This screen held no control at all, so any of those left the subbie
          with their claim on file and no way to reach it. */}
      <p className="mt-3 text-sm text-muted-foreground">
        {lastDigits ? "Not received it? " : ""}
        <Link href="/contact" className="underline">
          Get in touch
        </Link>{" "}
        and we will get it to you.
      </p>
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
