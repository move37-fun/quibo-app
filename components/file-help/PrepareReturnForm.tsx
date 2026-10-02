"use client";

/**
 * "Prepare my return" form (client island) — the PII-collection step reached only through
 * DeclarationGate's onConfirmed, behind the PAPER_POST_FLOW_ENABLED gate. It collects the SA100 personal
 * details the generator needs (name / UTR / NI / address), then POSTs them together with the
 * figures already in calculator state to /api/prepared-return.
 *
 * TWO SCREENS, ONE STEP. The form submits ONCE, to `?format=boxes`, which validates
 * everything and hands back the prepared box rows. Then `ReturnReadyView` shows the finished
 * return with BOTH ways to file on it: the official SA100 + SA103S to download, print, sign and
 * post (a second POST at `?format=pdf` — the earlier, 31 October deadline), and the
 * self-employment figures with their box numbers to type into their own HMRC account, next to
 * HMRC's sign-in link (the following 31 January). Both deadlines are printed WITH THEIR YEAR
 * from config/hmrc-boxes.ts, never as literals in a component.
 * Either way the customer files: software-not-agent, we prepare the figures.
 *
 * WARNING: IT WAS THREE SCREENS UNTIL 9 SEP 2026 — a `FilingRouteChoice` screen sat in the
 * middle and made the subbie pick print or online before showing either. Rich's page 8 of
 * 4 September asks for one page with everything on it, so that screen is deleted and
 * `PREPARE_PANES` holds a single token. Do not reintroduce the fork without taking it back
 * to Rich.
 *
 * The second screen is a state WITHIN this step, not a step token — nothing here is reachable
 * by URL, because `clampStep` deliberately never restores `prepare_return` (see the
 * declaration comment in `requestBody`).
 *
 * PII HANDLING: both case journeys save filing details and the completed PDF
 * privately for 30 days. A successful charge unlocks the exact file; a reload
 * restores the filing draft and review stage. Details never enter analytics or logs.
 *
 * Mirrors CaptureForm's react-hook-form + zod conventions so it stays in the existing
 * design language.
 */

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import {
  CHOICE_UNANSWERED,
  ChoiceRow,
} from "@/components/file-help/fields/ChoiceRow";
import { TradingDateField } from "@/components/file-help/fields/TradingDateField";
import { ReturnReadyView } from "@/components/file-help/ReturnReady";
import { DateOfBirthField } from "@/components/forms/DateField";
import { FormErrorSummary } from "@/components/forms/FormErrorSummary";
import { TextField } from "@/components/forms/TextField";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  DECLARATION_STATEMENT_IDS,
  DECLARATION_VERSION,
} from "@/config/declaration";
import {
  SA103S_TAX_YEAR_END,
  SA103S_TAX_YEAR_START,
} from "@/config/hmrc-boxes";
import {
  SA_PDF_TEMPLATE_VERSION,
  SA100_TR2_QUESTIONS,
  type Sa100Tr2QuestionKey,
} from "@/config/hmrc-pdf-layout";
import {
  FILING_DRAFT_RETENTION_DAYS,
  isRetainedForCustomer,
  PREPARED_RETURN_PDF_RETENTION_DAYS,
  RETURN_RECORD_RETENTION_PERIOD,
} from "@/config/retention";
import {
  isSupportedTaxRegion,
  isTaxRegion,
  TAX_REGION_OPTIONS,
  type TaxRegion,
} from "@/config/tax-rates";
import { tr2HintFor } from "@/config/tr2-hints";
import type { PreparePane } from "@/lib/calculator/steps";
import { isValidNino, isValidUtr } from "@/lib/cis-documents/validation";
import { parseFilingDraftValues } from "@/lib/filing/filing-draft-values";
import type { OnlineHandover } from "@/lib/filing/online-handover";
import type { FilingFigures } from "@/lib/filing/sa103s-return";
import type { CaseOwnership } from "@/lib/upload/case-ownership";

/** The optional repayment block (SA100 boxes 4–7) — all four, or none. */
const BANK_FIELDS = [
  "bankName",
  "accountHolder",
  "sortCode",
  "accountNumber",
] as const;

/** Longest business description that still fits SA103S box 1 (mirrors the route's limit). */
const MAX_BUSINESS_DESCRIPTION = 60;

/** Strip the spaces/dashes people type into sort codes before counting digits. */
const digitsOnly = (v: string) => v.replace(/[\s-]/g, "");

/**
 * A date inside the tax year the form covers — mirrors the route's `asTradingDate` so the
 * client and server agree on what SA103S boxes 5 and 6 will accept. ISO dates compare as
 * strings, and the shared date picker emits the same ISO shape.
 */
const isTradingDate = (v: string | undefined): boolean =>
  Boolean(
    v &&
      /^\d{4}-\d{2}-\d{2}$/.test(v) &&
      v >= SA103S_TAX_YEAR_START &&
      v <= SA103S_TAX_YEAR_END,
  );

// SA100 personal details. UTR/NI reuse the SAME validators as the CIS upload flow
// (lib/cis-documents/validation) so client and server rules can't drift. Address line2 is
// optional; everything else is required for a postable return.
const prepareSchema = z
  .object({
    // Where HMRC treats them as resident, which SELECTS THE INCOME TAX BAND TABLE.
    // `z.string()` + a superRefine below rather than a field-level refinement, for the
    // same reason as 5Q/6Q and the TR2 questions: a `.refine` narrows the inferred type
    // to the region union, which the deliberately-unanswered default cannot satisfy.
    region: z.string(),
    fullName: z.string().trim().min(1, "Please enter your full name."),
    utr: z.string().trim().refine(isValidUtr, {
      message: "That UTR doesn't look right. It should be 10 digits.",
    }),
    nino: z.string().trim().refine(isValidNino, {
      message: "That National Insurance number doesn't look right.",
    }),
    // The date picker gives us ISO "YYYY-MM-DD"; the route re-checks it is a real
    // calendar date and a plausible age.
    dateOfBirth: z
      .string()
      .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v.trim()), {
        message: "Please enter your date of birth.",
      }),
    addressLine1: z
      .string()
      .trim()
      .min(1, "Please enter the first line of your address."),
    addressLine2: z.string().trim().max(120).optional(),
    town: z.string().trim().min(1, "Please enter your town or city."),
    postcode: z.string().trim().min(1, "Please enter your postcode."),
    // SA103S box 2 — its own question, not a copy of `postcode`. Prefilled from the
    // correspondence postcode in the UI so it is one keystroke for a subbie working from home,
    // but still an answer they gave: their business address need not be their home.
    businessPostcode: z
      .string()
      .trim()
      .min(1, "Please enter the postcode of your business address."),
    businessDescription: z
      .string()
      .trim()
      .min(1, "Please say what work you do.")
      .max(
        MAX_BUSINESS_DESCRIPTION,
        `Please keep this under ${MAX_BUSINESS_DESCRIPTION} characters.`,
      ),
    // SA103S 5Q/6Q — "yes" | "no", REQUIRED, and their dates (boxes 5/6) required only when the
    // answer is Yes. All four are checked in the superRefine below rather than with field-level
    // refinements: a `.refine` here would narrow the inferred value type to "yes" | "no", which
    // the empty (deliberately unanswered) default then can't satisfy.
    startedInYear: z.string(),
    ceasedInYear: z.string(),
    startDate: z.string().trim().optional(),
    ceaseDate: z.string().trim().optional(),
    // The nine TR2 questions — "yes" | "no", all REQUIRED, none pre-selected. Declared
    // explicitly (rather than generated from SA100_TR2_QUESTIONS) so the inferred value type
    // names each field: adding a question to that list without adding it here is then a
    // compile error at the render loop, not a question silently left unasked. Same `z.string()`
    // + superRefine shape as 5Q/6Q above, and for the same reason — a `.refine` would narrow
    // the type to "yes" | "no", which the deliberately unanswered default cannot satisfy.
    employment: z.string(),
    selfEmployment: z.string(),
    partnership: z.string(),
    ukProperty: z.string(),
    foreign: z.string(),
    trusts: z.string(),
    capitalGains: z.string(),
    residence: z.string(),
    additionalInformation: z.string(),
    // Repayment block — optional, but all-or-nothing (see the superRefine below).
    bankName: z.string().trim().max(80).optional(),
    accountHolder: z.string().trim().max(80).optional(),
    sortCode: z.string().trim().optional(),
    accountNumber: z.string().trim().optional(),
  })
  .superRefine((v, ctx) => {
    // REGION FIRST, and it is the one question here that can end the flow rather than
    // just fail validation. Two distinct refusals, deliberately worded apart:
    //   · unanswered → ask. A default would be us choosing a band table on a return
    //     the subbie signs, which is the whole reason this moved off the calculator.
    //   · answered, but a region we hold no signed-off bands for (Scotland today) →
    //     we cannot prepare it at all. Computing it on rest-of-UK bands would produce
    //     a return that reconciles against every other box on the form and is wrong.
    // app/api/prepared-return re-checks both; this exists so the subbie is told before
    // filling in a long form, not after a 400.
    if (!isTaxRegion(v.region)) {
      ctx.addIssue({
        code: "custom",
        path: ["region"],
        message: "Please tell us where your main home is.",
      });
    } else if (!isSupportedTaxRegion(v.region)) {
      ctx.addIssue({
        code: "custom",
        path: ["region"],
        message:
          "We can't prepare a return for Scotland yet. Scotland sets its own income tax rates.",
      });
    }
    // All nine TR2 questions must be answered. HMRC requires an X in Yes or No against every
    // one of them, and — the reason this form asks at all — a default here is a statement the
    // subbie never made on a return they sign. What a "Yes" MEANS is not decided here: the
    // return is refused by app/api/prepared-return, which owns that judgement and its wording.
    for (const { key } of SA100_TR2_QUESTIONS) {
      if (v[key] !== "yes" && v[key] !== "no") {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "Please answer Yes or No.",
        });
      }
    }
    // SA103S 5Q/6Q must each be answered — the form prints "you must put 'X' in one box" — and
    // a Yes must carry its date (box 5 / box 6), inside the tax year the question is about.
    for (const [answer, date, dateLabel] of [
      ["startedInYear", "startDate", "the date your business started"],
      ["ceasedInYear", "ceaseDate", "your final date of trading"],
    ] as const) {
      if (v[answer] !== "yes" && v[answer] !== "no") {
        ctx.addIssue({
          code: "custom",
          path: [answer],
          message: "Please answer Yes or No.",
        });
        continue;
      }
      if (v[answer] === "yes" && !isTradingDate(v[date])) {
        ctx.addIssue({
          code: "custom",
          path: [date],
          message: `Please give ${dateLabel}, between 6 April 2025 and 5 April 2026.`,
        });
      }
    }
    // Started AND ceased in the same year is legitimate, but only in that order.
    if (
      v.startedInYear === "yes" &&
      v.ceasedInYear === "yes" &&
      isTradingDate(v.startDate) &&
      isTradingDate(v.ceaseDate) &&
      (v.ceaseDate as string) < (v.startDate as string)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["ceaseDate"],
        message: "This is before the date your business started.",
      });
    }

    // All four blank is the supported "don't fill boxes 4–7" case. Once ANY is filled we
    // require the rest, because a half-filled sort code on a posted return is worse than none.
    const filled = BANK_FIELDS.filter((k) => (v[k] ?? "").trim().length > 0);
    if (filled.length === 0) return;
    for (const k of BANK_FIELDS) {
      if (!(v[k] ?? "").trim()) {
        ctx.addIssue({
          code: "custom",
          path: [k],
          message: "Fill in all your bank details, or leave them all blank.",
        });
      }
    }
    if (v.sortCode && !/^\d{6}$/.test(digitsOnly(v.sortCode))) {
      ctx.addIssue({
        code: "custom",
        path: ["sortCode"],
        message: "A sort code is 6 digits.",
      });
    }
    if (v.accountNumber && !/^\d{8}$/.test(digitsOnly(v.accountNumber))) {
      ctx.addIssue({
        code: "custom",
        path: ["accountNumber"],
        message: "An account number is 8 digits.",
      });
    }
  });

type PrepareValues = z.infer<typeof prepareSchema>;

/** One readable label/value pair in the prepayment filing-detail review. */
function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 border-b border-border/60 py-2.5 last:border-b-0 sm:grid-cols-[11rem_1fr] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm font-medium text-foreground">
        {value}
      </dd>
    </div>
  );
}

export function PrepareReturnForm({
  figures,
  ownership,
  leadId,
  taxYear,
  region,
  businessDescription,
  initialFullName,
  onBack,
  pane,
  onPane,
  onDirtyChange,
  onRouteChosen,
  preflightOnly = false,
  onPreflight,
  autoDownloadWhenReady = false,
}: {
  /**
   * The filing figures to SHOW. From the calculator's estimate on the calculator
   * route, and from the authorised snapshot on the dashboard route.
   *
   * Display only when `ownership` is set: the route re-reads the money
   * server-side in that mode and ignores whatever this posts, so these two can
   * never disagree on the printed return even though both travel in the body.
   */
  figures: FilingFigures;
  /**
   * Prepare the return from the figures this case already has AUTHORISED,
   * rather than from the posted ones — and prove which case that is.
   *
   * ⛔ ONE PROP, NOT TWO. It replaced `authorizedCase?: { leadId }` on 16 Sep
   * 2026, when the route grew a second door. Both members mean the same claim
   * ("prepare from the snapshot for this case"), and keeping a lead-shaped prop
   * beside a proof-shaped one is how the two ends of a wire drift apart.
   *
   * Two callers set it: the signed-in dashboard's `{ kind: "session", leadId }`,
   * and the tokenised journey's `{ kind: "token", token }`. It is a CLAIM, never
   * a credential — the route re-derives the lead from whichever member arrives.
   * Absent in the anonymous mode, whose figures are the caller's own assertion
   * with no authorisation behind them.
   */
  ownership?: CaseOwnership;
  /**
   * The calculator's captured lead, when there is one.
   *
   * Used for ONE thing: attributing a TR2 refusal, so a return we could not
   * prepare becomes a lead somebody can follow up rather than a dead end. Not
   * needed on the dashboard route, where `authorizedCase` already carries a
   * verified lead. Undefined is ordinary — this step is reachable without
   * capture.
   */
  leadId?: string;
  /** Tax year the return is for — chosen upstream on the input step; shown, not re-asked. */
  taxYear: string;
  /**
   * Income tax regime, WHEN IT IS ALREADY KNOWN — supply it and the question is not
   * asked; omit it and this form asks.
   *
   * ⚠️ OPTIONAL SINCE 2026-09-03, and which caller passes it is the whole point.
   * The DASHBOARD route passes one: there the region is evidence-backed, the
   * authorised figures were computed on it, and re-asking would let a customer
   * contradict what they already authorised. The CALCULATOR route passes nothing,
   * because the question came off the estimate form (one input) and nobody has been
   * asked — so defaulting here would put a band table the subbie never confirmed
   * onto a return they sign and post.
   *
   * The route still rejects a missing or unsupported value rather than defaulting, so
   * an unanswered question fails closed either way.
   */
  region?: TaxRegion;
  /** Default for SA103S box 1, from the calculator's trade. Editable — see the field below. */
  businessDescription: string;
  /** Captured lead name when available. A starting value only; the customer can correct it. */
  initialFullName?: string | null;
  /** Go back a step. The only current caller, PreparedReturnFlow, returns to the dashboard case page. */
  onBack: () => void;
  /**
   * Which of this step's three screens to show, owned by the parent so each has
   * its own history entry — see PREPARE_PANES. Null is the form itself.
   */
  pane: PreparePane | null;
  /** Move between panes. The parent pushes history; this component never does. */
  onPane: (next: PreparePane | null) => void;
  /**
   * Reports typed answers that have not yet been saved, so the parent can
   * cancel a Back that would destroy them. Case-owned forms save a private,
   * short-lived draft; the anonymous form remains in memory only.
   */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Told which route the subbie picked, so the PARENT can fire the analytics event with
   * trade/town — this component never builds an event payload itself. Optional: the form
   * works without a listener.
   */
  onRouteChosen?: (route: "online" | "post") => void;
  /** Validate every PDF field before the token journey can take payment. */
  preflightOnly?: boolean;
  onPreflight?: (body: Record<string, unknown> | null) => void;
  /** Paid token cases receive the PDF as soon as preparation succeeds. */
  autoDownloadWhenReady?: boolean;
}) {
  const form = useForm<PrepareValues>({
    // FormErrorSummary owns focus on a failed submit; RHF's default would move
    // focus to the first invalid field at the same moment and race it.
    shouldFocusError: false,
    resolver: zodResolver(prepareSchema),
    defaultValues: {
      // Pre-filled from the prop when the caller knows it (dashboard), otherwise
      // UNANSWERED — never rest-of-UK. Reusing CHOICE_UNANSWERED rather than "" so the
      // sentinel has one definition across every unanswered question on this form.
      region: region ?? CHOICE_UNANSWERED,
      fullName: initialFullName?.trim() ?? "",
      utr: "",
      nino: "",
      dateOfBirth: "",
      addressLine1: "",
      addressLine2: "",
      town: "",
      postcode: "",
      businessPostcode: "",
      businessDescription,
      // Deliberately CHOICE_UNANSWERED: pre-selecting "no" would answer a tax question for them.
      startedInYear: CHOICE_UNANSWERED,
      ceasedInYear: CHOICE_UNANSWERED,
      startDate: "",
      ceaseDate: "",
      // Same for all nine TR2 questions, and this is the change PR #213 was overruled to make:
      // we used to answer eight of them "No" for every subbie without asking. Built from the
      // canonical list so a new question defaults to unanswered rather than to `undefined`.
      ...(Object.fromEntries(
        SA100_TR2_QUESTIONS.map(({ key }) => [key, CHOICE_UNANSWERED]),
      ) as Record<Sa100Tr2QuestionKey, string>),
      bankName: "",
      accountHolder: "",
      sortCode: "",
      accountNumber: "",
    },
  });
  // Server/network failures aren't field-level — surfaced above the button (mirrors CaptureForm).
  const [serverError, setServerError] = useState<string | null>(null);
  // The prepared box rows, once the server has validated and prepared the return. Non-null is
  // what advances this component from the form to the route choice — so a route can never be
  // offered for a return the route refused.
  const [handover, setHandover] = useState<OnlineHandover | null>(null);
  // The paper route's own in-flight + error state, separate from the form's submit state.
  const [downloading, setDownloading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [preflightSubmitted, setPreflightSubmitted] = useState(false);
  const [reviewedValues, setReviewedValues] = useState<PrepareValues | null>(
    null,
  );
  const [summaryConfirmed, setSummaryConfirmed] = useState(false);
  const [storedPdfReady, setStoredPdfReady] = useState(false);
  const hadPreflightThisVisit = useRef(false);
  const attemptedStoredDownload = useRef(false);
  const formElement = useRef<HTMLFormElement>(null);
  const detailsReviewHeading = useRef<HTMLDivElement>(null);
  const [draftStatus, setDraftStatus] = useState<
    "loading" | "saved" | "saving" | "error"
  >(ownership && preflightOnly ? "loading" : "saved");
  const draftLoaded = useRef(false);
  const reviewPhase = useRef(false);
  const pendingSave = useRef<Promise<void> | null>(null);
  const saveFailed = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftRevision = useRef(0);
  const ownershipKind = ownership?.kind;
  const ownershipKey =
    ownership?.kind === "token" ? ownership.token : ownership?.leadId;

  // Restore only after the server verifies this case. A failed read must not
  // display blank fields that could overwrite a previously saved draft.
  useEffect(() => {
    if (!preflightOnly || !ownershipKind || !ownershipKey) return;
    let cancelled = false;
    void (async () => {
      try {
        const proof =
          ownershipKind === "token"
            ? { kind: "token", token: ownershipKey }
            : { kind: "session", leadId: ownershipKey };
        const response = await fetch("/api/filing-draft", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "load", ownership: proof }),
        });
        const body = (await response.json()) as {
          draft?: { values?: unknown; reviewed?: boolean } | null;
        };
        if (!response.ok) throw new Error("draft_read_failed");
        const values =
          body.draft?.values === undefined
            ? null
            : parseFilingDraftValues(body.draft.values);
        if (body.draft && !values) throw new Error("draft_invalid");
        if (cancelled) return;
        reviewPhase.current = Boolean(body.draft?.reviewed);
        if (values) {
          form.reset(values);
          if (body.draft?.reviewed) {
            setReviewedValues(values);
            setPreflightSubmitted(true);
          }
        }
        draftLoaded.current = true;
        saveFailed.current = false;
        setDraftStatus("saved");
      } catch {
        if (!cancelled) setDraftStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [preflightOnly, ownershipKind, ownershipKey, form]);

  useEffect(() => {
    if (!preflightOnly || !ownershipKind || !ownershipKey) return;
    const proof =
      ownershipKind === "token"
        ? { kind: "token", token: ownershipKey }
        : { kind: "session", leadId: ownershipKey };
    const subscription = form.watch((rawValues) => {
      if (!draftLoaded.current || reviewPhase.current) return;
      const values = parseFilingDraftValues(rawValues);
      if (!values) return;
      const revision = ++draftRevision.current;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      setDraftStatus("saving");
      saveTimer.current = setTimeout(() => {
        const previous = pendingSave.current ?? Promise.resolve();
        pendingSave.current = previous.then(async () => {
          try {
            const response = await fetch("/api/filing-draft", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                action: "save",
                ownership: proof,
                values,
              }),
            });
            if (revision === draftRevision.current) {
              saveFailed.current = !response.ok;
              setDraftStatus(response.ok ? "saved" : "error");
            }
          } catch {
            if (revision === draftRevision.current) {
              saveFailed.current = true;
              setDraftStatus("error");
            }
          }
        });
      }, 450);
    });
    return () => {
      subscription.unsubscribe();
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [preflightOnly, ownershipKind, ownershipKey, form]);

  useEffect(() => {
    if (!preflightOnly || !preflightSubmitted || !reviewedValues) return;
    const heading = detailsReviewHeading.current;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [preflightOnly, preflightSubmitted, reviewedValues]);

  const { isDirty } = form.formState;

  // ── the region question ────────────────────────────────────────────────────
  // Asked only when the caller did not supply one; see the `region` prop.
  const asksRegion = region === undefined;
  const regionAnswer = form.watch("region");
  // The label for the closed trigger, resolved here rather than left to
  // <SelectValue/>'s own lookup. Base UI resolves that against Select.Root's `items`
  // and prints the RAW VALUE without it — which is how "rest_of_uk" once shipped to a
  // subbie (see .claude/rules/design-system.md). Rendering the label explicitly cannot
  // regress that way, and doubles as the "please choose" state.
  const regionLabel = TAX_REGION_OPTIONS.find(
    (option) => option.value === regionAnswer,
  )?.label;
  // A real region we hold no signed-off band table for. Distinct from "unanswered":
  // this one is a dead end rather than a prompt, so it blocks submission outright
  // instead of waiting for a failed validation pass.
  const regionRefused =
    isTaxRegion(regionAnswer) && !isSupportedTaxRegion(regionAnswer);

  // Tell the parent when there is typed work to protect, so it can cancel a Back
  // that would leave the step. Reported rather than acted on here: the parent
  // owns the history, and one decision point beats two racing listeners.
  useEffect(() => {
    onDirtyChange?.(isDirty && (!ownership || draftStatus !== "saved"));
    // On unmount there is nothing left to protect — a stale `true` would block a
    // later Back on a step that no longer holds anything.
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange, ownership, draftStatus]);

  // The other half of the same guard, for the exits history cannot see: a reload,
  // a closed tab, a typed URL. `beforeunload` does NOT fire for this flow's own
  // navigation (it moves by pushState), which is why the popstate veto above
  // exists separately rather than as a fallback.
  useEffect(() => {
    if (!isDirty || (ownership && draftStatus === "saved")) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      // Still required by some browsers to trigger the prompt; the string itself
      // has been ignored for years, so no copy is worth writing here.
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty, ownership, draftStatus]);

  // Returning to the form — by the in-page Back or the browser's — invalidates the
  // prepared figures, because the subbie can now edit a field. Re-showing box rows
  // built from the OLD values is exactly the mismatch this flow cannot have, and
  // the next submit re-prepares them from the server anyway.
  useEffect(() => {
    if (pane === null) setHandover(null);
  }, [pane]);

  // Presentational only — the zod schema remains the authority on completeness. Watching
  // the canonical key list rather than a hard-coded nine keeps this from drifting if a
  // question is added to SA100_TR2_QUESTIONS.
  const tr2Answered = form
    .watch(SA100_TR2_QUESTIONS.map(({ key }) => key))
    .filter((answer) => answer !== CHOICE_UNANSWERED).length;

  /**
   * The request body, built ONCE for both formats.
   *
   * Extracted when the paper route became a second request: two literals would drift, and a
   * PDF prepared from a different body than the boxes the subbie just read is the exact
   * failure this flow cannot have.
   */
  function requestBody(values: PrepareValues) {
    return {
      personal: {
        fullName: values.fullName,
        utr: values.utr,
        nino: values.nino,
        dateOfBirth: values.dateOfBirth,
        address: {
          line1: values.addressLine1,
          // Omit line2 from the payload when blank so the generator skips the line.
          line2: values.addressLine2?.trim() ? values.addressLine2 : undefined,
          town: values.town,
          postcode: values.postcode,
        },
        businessPostcode: values.businessPostcode,
        businessDescription: values.businessDescription,
        taxYear,
        // The ANSWER, not the prop: identical when the caller supplied one (it seeds
        // the field), and the subbie's own answer when it did not. The schema has
        // already rejected anything unanswered or unsupported, so this is a real,
        // supported region by the time it is sent.
        region: values.region as TaxRegion,
        // SA103S 5Q/6Q. The schema guarantees each is "yes" or "no" here, and that a "yes"
        // carries a valid in-year date; a date typed then switched back to "no" is dropped
        // rather than sent, so it can never reach box 5 / box 6.
        trading: {
          startedInYear: values.startedInYear === "yes",
          ceasedInYear: values.ceasedInYear === "yes",
          ...(values.startedInYear === "yes"
            ? { startDate: values.startDate }
            : {}),
          ...(values.ceasedInYear === "yes"
            ? { ceaseDate: values.ceaseDate }
            : {}),
        },
        // The nine TR2 answers, as booleans. Built from the canonical list so a question
        // cannot be asked on screen and then dropped from the payload — which would reach
        // the route as unanswered and be refused, rather than silently defaulting.
        // `=== "yes"` is safe only because the schema has already rejected anything that
        // is not "yes" or "no"; an unanswered question never gets this far.
        supplementaryPages: Object.fromEntries(
          SA100_TR2_QUESTIONS.map(({ key }) => [key, values[key] === "yes"]),
        ),
        // Omit the whole block unless they filled it in — the schema already guarantees
        // it's either all present or all blank, so testing one field is enough.
        ...(values.sortCode?.trim()
          ? {
              bankDetails: {
                bankName: values.bankName,
                accountHolder: values.accountHolder,
                sortCode: digitsOnly(values.sortCode),
                accountNumber: digitsOnly(values.accountNumber ?? ""),
              },
            }
          : {}),
      },
      figures,
      // Sent ALONGSIDE the figures, not instead of them, and the route prefers
      // neither — it ignores the body's figures entirely whenever this is
      // present. Keeping both in one shape means the request is identical on
      // both routes apart from this key.
      ...(ownership ? { ownership } : {}),
      // Only so a refusal can be attributed to a lead — the route reads it
      // nowhere else, and prefers the verified authorised case when both exist.
      ...(leadId ? { leadId } : {}),
      // The declaration was already confirmed on the preceding step (the calculator
      // only reaches this form via DeclarationGate's onConfirmed, which requires all
      // four ticked), so every statement is true here. The prepared-return route is the
      // authoritative gate and re-validates these against the current version.
      declaration: {
        confirmations: Object.fromEntries(
          DECLARATION_STATEMENT_IDS.map((id) => [id, true]),
        ),
        declarationVersion: DECLARATION_VERSION,
      },
    };
  }

  async function onSubmit(values: PrepareValues) {
    setServerError(null);
    // Clear the PAPER route's state too. A subbie can come Back from the choice screen, fix a
    // field and resubmit: without this, the previous PDF failure is still in state and
    // reappears under a Download button nobody has pressed this time.
    setPdfError(null);

    if (preflightOnly) {
      reviewPhase.current = true;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (pendingSave.current) await pendingSave.current;
      // The last edit can still be inside the debounce window. Persist the
      // submitted values before generating the PDF, including after an older
      // autosave failed, so a failed preflight never discards that edit.
      const draftResponse = await fetch("/api/filing-draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "save",
          ownership,
          values,
        }),
      }).catch(() => null);
      saveFailed.current = !draftResponse?.ok;
      setDraftStatus(draftResponse?.ok ? "saved" : "error");
      if (saveFailed.current) {
        reviewPhase.current = false;
        setServerError(
          "Your details could not be saved. Please try again before continuing.",
        );
        return;
      }
      try {
        const response = await fetch("/api/prepared-return?format=preflight", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...requestBody(values), draftValues: values }),
        });
        const outcome = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        if (!response.ok) {
          reviewPhase.current = false;
          setServerError(
            outcome?.error ?? "Please check your details and try again.",
          );
          return;
        }
        setPreflightSubmitted(true);
        setReviewedValues(values);
        hadPreflightThisVisit.current = true;
      } catch {
        reviewPhase.current = false;
        setServerError("Network error. Please try again.");
      }
      return;
    }

    // `?format=boxes` — the server validates EVERYTHING and prepares the return, then hands
    // back the box rows. Asking for these first (rather than the PDF) is what lets the choice
    // screen appear only after a return the server accepted: every refusal — wrong tax year,
    // turnover at or above the short-form limit, a net loss, a blocking TR2 answer, an
    // unconfirmed declaration — surfaces here, before either route is offered.
    let res: Response;
    try {
      res = await fetch("/api/prepared-return?format=boxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody(values)),
      });
    } catch {
      setServerError("Network error. Please try again.");
      return;
    }

    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      handover?: OnlineHandover;
      error?: string;
    } | null;

    if (!res.ok || !body?.ok || !body.handover) {
      setServerError(body?.error ?? "Something went wrong. Please try again.");
      return;
    }

    setHandover(body.handover);
    // Its own history entry, so Back from the finished return returns HERE — to the
    // form, with every typed value intact — instead of unmounting the step.
    onPane("ready");
    if (autoDownloadWhenReady) void downloadPdf();
  }

  // After a successful charge, finish with the same in-memory answers that
  // passed preflight. A failed or pending charge never reaches this branch.
  useEffect(() => {
    if (!preflightOnly && preflightSubmitted) {
      setPreflightSubmitted(false);
      formElement.current?.requestSubmit();
    }
  }, [preflightOnly, preflightSubmitted]);

  // A paid customer returning on their link can download the already-prepared
  // artifact without re-entering their UTR or bank details. If retention has
  // expired, the form remains available to regenerate it at no extra charge.
  // The ref makes this a one-shot attempt when the paid pane first appears.
  // biome-ignore lint/correctness/useExhaustiveDependencies: downloadPdf is recreated on render; the ref guarantees one attempt with current form values.
  useEffect(() => {
    if (
      preflightOnly ||
      !autoDownloadWhenReady ||
      hadPreflightThisVisit.current ||
      attemptedStoredDownload.current
    )
      return;
    attemptedStoredDownload.current = true;
    void downloadPdf().then((downloaded) => setStoredPdfReady(downloaded));
  }, [preflightOnly, autoDownloadWhenReady]);

  /**
   * The paper route: re-POST for the PDF and download it.
   *
   * The token path sends the same body for a legacy or expired-artifact fallback;
   * its normal paid download reads the exact file stored at preflight. Other
   * entry points remain stateless and build from this request body.
   *
   * `form.getValues()` is the RAW field values, where `onSubmit` was handed zod's PARSED ones —
   * the schema's only transforms are `.trim()`, and the route trims every string it reads
   * (`asRequired`), so the two bodies mean the same thing. Add a transform with real semantics
   * to the schema and that stops being true: capture the submitted values instead.
   */
  async function downloadPdf(): Promise<boolean> {
    setPdfError(null);
    setDownloading(true);
    try {
      const res = await fetch("/api/prepared-return?format=pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody(form.getValues())),
      });
      if (
        !res.ok ||
        !res.headers.get("content-type")?.includes("application/pdf")
      ) {
        // Error responses are JSON { ok:false, error }; fall back to a generic message.
        const msg = await res
          .json()
          .then((b: { error?: string }) => b.error)
          .catch(() => undefined);
        setPdfError(msg ?? "Something went wrong. Please try again.");
        return false;
      }
      // Download via a temporary blob URL + programmatic anchor click, so the subbie gets a
      // real file to print, sign and post (no pop-up to be blocked).
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      // Hyphenated: taxYear is "2025/26" and a "/" in a download filename is a path separator.
      a.download = `prepared-tax-return-${taxYear.replace(/\//g, "-")}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Revoke shortly after so the download has started (immediate revoke can race it).
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return true;
    } catch {
      setPdfError("Network error. Please try again.");
      return false;
    } finally {
      setDownloading(false);
    }
  }

  // We hold one year of official templates and one signed-off box map, so any other year can't
  // be prepared. Say so BEFORE they fill anything in, rather than letting the route 400 them
  // after the work. Normalised because the selector uses "2025/26" and the form year "2025-26".
  if (taxYear.replace(/\//g, "-") !== SA_PDF_TEMPLATE_VERSION) {
    const supported = SA_PDF_TEMPLATE_VERSION.replace("-", "/");
    return (
      <div>
        <h2 className="text-2xl font-bold">
          We can&apos;t prepare that year yet
        </h2>
        <p className="text-muted-foreground mt-2 text-sm">
          You chose the {taxYear} tax year, but we can only prepare the official
          SA100 and SA103S for {supported} at the moment. Those are the forms we
          hold. For {taxYear} you can file free at gov.uk, or ask an accountant.
        </p>
        <Button
          type="button"
          variant="subtle-link"
          onClick={onBack}
          className="w-full mt-3"
        >
          Back
        </Button>
      </div>
    );
  }

  if (preflightOnly && draftStatus === "loading") {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground" role="status">
          Loading your saved filing details…
        </p>
      </Card>
    );
  }
  if (preflightOnly && draftStatus === "error" && !draftLoaded.current) {
    return (
      <Card className="p-6">
        <p className="text-sm text-destructive" role="alert">
          We couldn&apos;t load your saved filing details. Reload to retry
          before continuing.
        </p>
      </Card>
    );
  }

  // Which screen shows is decided by the PANE, so the finished return has its own history
  // entry and Back walks ready → form. It still requires `handover`: a pane restored or
  // forward-navigated without prepared figures falls through to the form rather than
  // rendering a finished return the server never produced.
  if (pane === "ready" && handover) {
    return (
      <ReturnReadyView
        handover={handover}
        onDownloadPdf={() => {
          onRouteChosen?.("post");
          void downloadPdf();
        }}
        downloading={downloading}
        downloadError={pdfError}
        // The "online" half of `filing_route_chosen`. There is no route-choice click left
        // to hang it on, so following HMRC's sign-in link carries it — see the prop's own
        // comment for why that is the honest equivalent.
        onSignInToHmrc={() => onRouteChosen?.("online")}
        // Return to the form. Returning the PANE to its ground state re-renders the
        // form JSX — but the SAME `form` (react-hook-form) instance keeps every typed
        // value, because it lives in this component's state and was never torn down;
        // only the returned JSX changed between renders. That is now true of the
        // BROWSER's Back too, which lands on the same pane through the same path.
        onBack={() => onPane(null)}
      />
    );
  }

  if (storedPdfReady && !handover) {
    return (
      <Card data-slot="paid-return-download">
        <CardHeader>
          <CardTitle>Your completed PDF is ready</CardTitle>
          <CardDescription>
            Download it, check every detail, then sign and file it with HMRC.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            type="button"
            onClick={() => void downloadPdf()}
            disabled={downloading}
          >
            {downloading ? "Downloading…" : "Download your return again"}
          </Button>
          {pdfError && <FieldError className="mt-3">{pdfError}</FieldError>}
        </CardContent>
      </Card>
    );
  }

  if (preflightOnly && preflightSubmitted && reviewedValues) {
    const address = [
      reviewedValues.addressLine1,
      reviewedValues.addressLine2,
      reviewedValues.town,
      reviewedValues.postcode,
    ]
      .filter(Boolean)
      .join(", ");
    return (
      <Card data-slot="filing-details-checked">
        <CardHeader>
          <CardTitle
            ref={detailsReviewHeading}
            role="heading"
            aria-level={2}
            tabIndex={-1}
            className="scroll-mt-6"
          >
            Check the details on your return
          </CardTitle>
          <CardDescription>
            Your PDF has been prepared. Check these details carefully before you
            continue.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl>
            <DetailRow label="Full name" value={reviewedValues.fullName} />
            <DetailRow label="UTR" value={reviewedValues.utr} />
            <DetailRow
              label="National Insurance number"
              value={reviewedValues.nino}
            />
            <DetailRow
              label="Date of birth"
              value={reviewedValues.dateOfBirth}
            />
            <DetailRow label="Address" value={address} />
            <DetailRow
              label="Business"
              value={reviewedValues.businessDescription}
            />
            <DetailRow
              label="Business postcode"
              value={reviewedValues.businessPostcode}
            />
            <DetailRow
              label="Trading dates"
              value={`Started this year: ${reviewedValues.startedInYear === "yes" ? reviewedValues.startDate : "No"}; ceased this year: ${reviewedValues.ceasedInYear === "yes" ? reviewedValues.ceaseDate : "No"}`}
            />
            <DetailRow
              label="Other return pages"
              value={
                SA100_TR2_QUESTIONS.filter(
                  ({ key }) =>
                    key !== "selfEmployment" && reviewedValues[key] === "yes",
                )
                  .map(({ label }) => label)
                  .join(", ") || "None declared"
              }
            />
            <DetailRow
              label="HMRC repayment account"
              value={
                reviewedValues.sortCode
                  ? `${reviewedValues.accountHolder}, ${reviewedValues.bankName}, sort code ${digitsOnly(reviewedValues.sortCode)}, account ${digitsOnly(reviewedValues.accountNumber ?? "")}`
                  : "Not provided (optional)"
              }
            />
          </dl>
          <div className="flex flex-wrap gap-3 pt-2">
            {!summaryConfirmed && (
              <Button
                type="button"
                onClick={() => {
                  setSummaryConfirmed(true);
                  onPreflight?.(requestBody(reviewedValues));
                }}
              >
                These details are correct, continue
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                reviewPhase.current = false;
                setPreflightSubmitted(false);
                setSummaryConfirmed(false);
                onPreflight?.(null);
              }}
            >
              Edit details
            </Button>
          </div>
          {summaryConfirmed && (
            <p className="text-sm text-muted-foreground">
              Your details are confirmed. Continue below to payment.
            </p>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <Form {...form}>
      <form ref={formElement} onSubmit={form.handleSubmit(onSubmit)}>
        <FormErrorSummary className="mb-4" />
        {preflightOnly && draftStatus === "saving" && (
          <p role="status" className="mb-4 text-sm text-muted-foreground">
            Saving your details…
          </p>
        )}
        {preflightOnly && draftStatus === "error" && (
          <div role="alert" className="mb-4 space-y-2 text-sm text-destructive">
            <p>
              Your details are still on this page, but we couldn&apos;t save
              them. Try again before leaving or continuing.
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                if (!ownershipKind || !ownershipKey) return;
                const values = parseFilingDraftValues(form.getValues());
                if (!values) return;
                const proof =
                  ownershipKind === "token"
                    ? { kind: "token", token: ownershipKey }
                    : { kind: "session", leadId: ownershipKey };
                setDraftStatus("saving");
                try {
                  const response = await fetch("/api/filing-draft", {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                      action: "save",
                      ownership: proof,
                      values,
                    }),
                  });
                  saveFailed.current = !response.ok;
                  setDraftStatus(response.ok ? "saved" : "error");
                } catch {
                  saveFailed.current = true;
                  setDraftStatus("error");
                }
              }}
            >
              Retry saving
            </Button>
          </div>
        )}

        {/* Route-neutral: the subbie hasn't picked a way to file yet — both are offered
            together once the return is prepared (ReturnReadyView) — so this screen names
            neither medium and carries no deadline. The one line that must survive verbatim
            is "we don't file on your behalf": that's the product's legal posture
            (software, not an agent), not decoration. */}
        <h2 className="text-2xl font-bold">Prepare your return</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          We&apos;ll fill in your SA100 and SA103S for the {taxYear} tax year
          from your figures. Once they're ready, you choose how to file. We
          don't file on your behalf.
        </p>

        {/* ASKED BEFORE ANY PII, and the order is the point. This question can end the
            flow — we hold no signed-off Scottish bands — so asking it after the UTR,
            National Insurance number, date of birth and address would collect a page of
            identity data we then refuse to use. Data minimisation aside, it is simply
            unkind: the subbie fills in the longest form in the product to be told no.

            It lives here rather than on the calculator because THIS form produces a
            return the subbie signs and posts. The estimate can default to rest-of-UK
            and stay honest as an estimate; a return cannot. See the note in InputStep.

            A <Select> rather than a radio group: the options spell "Northern Ireland"
            out in full, because in a tax product "NI" reads as National Insurance, and
            that does not fit two side-by-side segments. NOTHING is pre-selected — same
            rule as the nine TR2 questions, because a defaulted answer here is a
            statement the subbie never made on a signed return. */}
        {asksRegion && (
          <Field className="mt-6">
            <FieldLabel htmlFor="sa100-region">
              Where&apos;s your main home?
            </FieldLabel>
            <Select
              value={regionAnswer}
              items={TAX_REGION_OPTIONS}
              onValueChange={(value) => {
                // Base UI hands back null when a selection is cleared. Write the
                // sentinel rather than null so the field stays a string and the
                // schema's "please answer" branch catches it.
                form.setValue("region", value ?? CHOICE_UNANSWERED, {
                  shouldValidate: true,
                  shouldDirty: true,
                });
              }}
            >
              <SelectTrigger id="sa100-region" className="w-full">
                <SelectValue>{regionLabel ?? "Please choose"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {TAX_REGION_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>
              This decides which income tax rates your return is worked out on.
              It&apos;s about where you live, not where you work.
            </FieldDescription>
            {/* The refusal, shown the moment it is chosen rather than on submit. The
                submit button is disabled alongside it, and app/api/prepared-return
                refuses the same region server-side — three layers, because the failure
                this prevents is a wrong tax return that looks perfectly filled in.

                No route to a human here, deliberately, matching RegionGateStep: there
                is no accountant who will vouch for the Scottish bands, so a contact
                link would generate a lead nobody can serve. */}
            {regionRefused && (
              <div className="border-destructive/40 bg-destructive/5 mt-2 rounded-2xl border p-4 text-sm">
                <p className="font-semibold">
                  We can&apos;t prepare a Scottish return yet
                </p>
                <p className="text-muted-foreground mt-2">
                  Scotland sets its own income tax rates, and we don&apos;t yet
                  have those signed off by our accountant. We&apos;d rather tell
                  you that than hand you a return worked out on the wrong rates.
                </p>
                <p className="text-muted-foreground mt-2">
                  Your estimate is still yours to keep, and you can file for
                  free at gov.uk.
                </p>
              </div>
            )}
          </Field>
        )}

        {/* ART. 13 AT THE POINT OF COLLECTION — on the screen itself, not behind a link.
            This is where the UTR and National Insurance number are handed over, and a
            retention promise made here cannot be corrected afterwards: you cannot
            retrospectively tell someone what you were going to do with data they have
            already given you.

            THE STATEMENTS ARE DELIBERATELY SEPARATE, ONE PER CATEGORY. Aaron passed an
            earlier draft on 2026-08-10 with one reservation — "you are telling them we
            keep records which I think sounds like it includes the source documentation" —
            and he was right: "the records behind your claim" reads to a subbie as their
            own bank statements. So our workings and their CIS statements each get their
            own sentence, and the last paragraph is the one that must not be missed. The
            live risk is a subbie binning a statement because they assumed we held it.
            Periods come from config/retention.ts, never as literals here, because
            app/privacy states the same figures and a figure written twice drifts.

            TWO WHITESPACE HAZARDS, both handled the way the rest of the flow handles them
            (see .claude/rules/design-system.md). The period is wrapped in <strong> rather
            than interpolated bare into the prose, so Biome owns the wrap and keeps the
            space around it — a bare expression that Biome pushes to its own line loses the
            space and ships "six yearsafter". And the apostrophes in that same paragraph
            are literal, not entities: an entity in a node that wraps after an expression
            loses its leading space under Turbopack, which no test catches because Vitest
            transforms with esbuild and esbuild keeps it. */}
        <div className="border-border bg-muted mt-6 rounded-2xl border p-4 text-sm">
          <p className="font-semibold">
            Why we need this, and how long we keep it
          </p>
          <p className="text-muted-foreground mt-2">
            We need your UTR, National Insurance number, date of birth and
            address because HMRC requires them on your tax return. We can&apos;t
            prepare the return without them.
          </p>
          {ownership && (
            <p className="text-muted-foreground mt-2">
              We save your filing details privately for up to{" "}
              {FILING_DRAFT_RETENTION_DAYS} days so you can resume this form. We
              store your completed PDF privately for up to{" "}
              {PREPARED_RETURN_PDF_RETENTION_DAYS} days so you can download it
              after payment or return to it if your browser closes. It includes
              the personal and repayment details you enter below.
            </p>
          )}
          <p className="text-muted-foreground mt-2">
            We keep <strong>our workings</strong> (the figures that go in each
            box, and how we got to them) for{" "}
            <strong>{RETURN_RECORD_RETENTION_PERIOD}</strong> after the end of
            the tax year they cover. That's how long HMRC can ask questions
            about a return, so it's how long we need to be able to show how your
            figures were reached. After that we delete them.
          </p>
          <p className="text-muted-foreground mt-2">
            We keep your <strong>CIS deduction statements</strong> for that same
            period, because they&apos;re the proof of the tax already taken off
            you.
          </p>
          {/* Shown exactly while we make no promise about the customer's own documents,
              so if a storage product ever lands this warning disappears rather than
              becoming a lie. Nothing here mentions such a tier: promising it at sign-up
              recreates the problem Aaron flagged. */}
          {!isRetainedForCustomer("customer_source_documents") && (
            <p className="mt-2">
              <strong>Keep your own bank statements and receipts.</strong>{" "}
              <span className="text-muted-foreground">
                We use them to work out your figures, but they&apos;re not part
                of the record above, so don&apos;t throw them away. If HMRC asks
                to see them, it asks you.
              </span>
            </p>
          )}
        </div>

        <FieldSet className="mt-6">
          <FieldLegend>Your details</FieldLegend>
          <FieldDescription>
            These go on the front page of your SA100, so they need to match what
            HMRC already holds for you.
          </FieldDescription>
          <FieldGroup>
            <TextField
              control={form.control}
              name="fullName"
              label="Full name"
              autoComplete="name"
            />
            <TextField
              control={form.control}
              name="utr"
              label="Unique Taxpayer Reference (UTR)"
              placeholder="10 digits"
              inputMode="numeric"
              autoComplete="off"
              description="On your HMRC letters and your CIS statements."
            />
            <TextField
              control={form.control}
              name="nino"
              label="National Insurance number"
              placeholder="e.g. AB123456C"
              autoComplete="off"
            />
            {/* HMRC asks for date of birth on SA100 box 1. The shared picker emits ISO
                without a locale-dependent DD/MM vs MM/DD conversion. */}
            <DateOfBirthField
              control={form.control}
              name="dateOfBirth"
              label="Date of birth"
            />
          </FieldGroup>
        </FieldSet>

        <FieldSet className="mt-6">
          <FieldLegend>Your address</FieldLegend>
          <FieldDescription>
            Where HMRC should write to you about this return.
          </FieldDescription>
          <FieldGroup>
            <TextField
              control={form.control}
              name="addressLine1"
              label="Address line 1"
              autoComplete="address-line1"
            />
            <TextField
              control={form.control}
              name="addressLine2"
              label="Address line 2 (optional)"
              autoComplete="address-line2"
            />
            <TextField
              control={form.control}
              name="town"
              label="Town or city"
              autoComplete="address-level2"
            />
            <TextField
              control={form.control}
              name="postcode"
              label="Postcode"
              autoComplete="postal-code"
            />
          </FieldGroup>
        </FieldSet>

        <FieldSet className="mt-6">
          <FieldLegend>About your business</FieldLegend>
          <FieldGroup>
            {/* SA103S box 2. Its OWN question, at Aaron's request ("please add that as a
                question too"), not a silent copy of the postcode above — a subbie's
                business address need not be their home. Prefilled from the correspondence
                postcode on first focus so the common "I work from home" case is one
                keystroke, while still being an answer they gave rather than one we
                assumed. */}
            <TextField
              control={form.control}
              name="businessPostcode"
              label="Postcode of your business address"
              autoComplete="off"
              description="If you work from home, this is your home postcode."
              onFocus={() => {
                // Only ever fills an EMPTY field, so it can never overwrite something
                // they typed. Leaves the value dirty and editable either way.
                if (!form.getValues("businessPostcode").trim()) {
                  const home = form.getValues("postcode").trim();
                  if (home) form.setValue("businessPostcode", home);
                }
              }}
            />
            {/* SA103S box 1. Pre-filled from the trade they picked, but editable — the
                generic "other" trade would otherwise describe everyone as
                "Subcontractor". */}
            <TextField
              control={form.control}
              name="businessDescription"
              label="What work do you do?"
              placeholder="e.g. Plumber"
              autoComplete="off"
            />
          </FieldGroup>
        </FieldSet>

        {/* SA103S 5Q/6Q and their dates (boxes 5/6). The form's own wording is used verbatim,
            because these are tax questions and paraphrasing risks changing what they ask. Both
            are required with nothing pre-selected: the form says "you must put 'X' in one box",
            and answering for the subbie would put a statement they never made on a return they
            sign. Most traded all year and answer No to both, which leaves boxes 5/6 blank. */}
        <FieldSet className="mt-6">
          <FieldLegend>When did you trade?</FieldLegend>
          <FieldDescription>
            The form asks these two questions about the {taxYear} tax year (6
            April 2025 to 5 April 2026). If you were working as a subcontractor
            for the whole year, the answer is No to both.
          </FieldDescription>
          <div>
            <ChoiceRow
              control={form.control}
              name="startedInYear"
              question="Did this business start after 5 April 2025?"
            />
            {form.watch("startedInYear") === "yes" && (
              // ChoiceRow supplies its own py-4/border-b rhythm; TradingDateField is a
              // bare FormItem with no margin of its own, so without this wrapper its
              // label sits flush against the hairlines above and below it.
              <div className="py-4">
                <TradingDateField
                  control={form.control}
                  name="startDate"
                  label="Date your business started"
                />
              </div>
            )}
            <ChoiceRow
              control={form.control}
              name="ceasedInYear"
              question="Did this business cease before 6 April 2026?"
            />
            {form.watch("ceasedInYear") === "yes" && (
              <div className="py-4">
                <TradingDateField
                  control={form.control}
                  name="ceaseDate"
                  label="Your final date of trading"
                />
              </div>
            )}
          </div>
        </FieldSet>

        {/* The nine TR2 questions. ASKED, not answered for them — Aaron, 6 Aug 2026: "We need
            to ask the client and anything other than a no at this stage we cannot proceed."
            Before that, the generator ticked "No" against eight of these for every subbie, so
            anyone with a PAYE job signed a return denying their employment income.

            Rendered from SA100_TR2_QUESTIONS so the screen cannot drift from the list the
            layout and the API both key off, and each carries the form's own heading verbatim —
            these are tax questions, and paraphrasing risks changing what is being asked. The
            copy says plainly what a Yes means, because a subbie who reads "we can't prepare
            this" AFTER answering has every incentive to go back and change the answer. */}
        <FieldSet className="mt-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <FieldLegend>What makes up your return?</FieldLegend>
            <span className="text-muted-foreground text-sm tabular-nums">
              {tr2Answered} of {SA100_TR2_QUESTIONS.length} answered
            </span>
          </div>
          {/* FieldDescription normally tightens up under a FieldLegend via an adjacent-sibling
              selector ([[data-variant=legend]+&]:-mt-1.5 in components/ui/field.tsx), but here
              the legend and the counter share a wrapping div, so FieldDescription's previous
              sibling is that div, not the legend — the selector never matches. Apply the same
              -mt-1.5 by hand so this section keeps the same heading-to-description spacing as
              "When did you trade?", which gets it for free. */}
          <FieldDescription className="-mt-1.5">
            Page TR 2 of the return asks these nine questions, and HMRC needs an
            answer to every one. Answer them honestly. If any answer other than
            Self-employment is Yes, your return needs extra pages we can&apos;t
            prepare yet, and we&apos;ll tell you who to speak to. Most
            subcontractors answer Yes to Self-employment and No to the rest.
          </FieldDescription>
          <div>
            {SA100_TR2_QUESTIONS.map(({ key, number, label }) => (
              <ChoiceRow
                key={key}
                control={form.control}
                name={key}
                question={`${number}. ${label}`}
                // HMRC's heading stays the question; the hint is secondary text
                // beneath it. LIVE since 2026-08-21: Aaron reviewed the wording,
                // so `tr2HintFor` returns a string rather than null. It stays the
                // single door — `TR2_HINTS_SIGNED_OFF` is the one-line rollback.
                hint={tr2HintFor(key)}
              />
            ))}
          </div>
        </FieldSet>

        {/* Repayment details — SA100 boxes 4–7. Optional for a valid return.
            In the token flow they are held only inside the private 30-day PDF. */}
        <FieldSet className="mt-6">
          <FieldLegend>Where should HMRC send your refund?</FieldLegend>
          <FieldDescription>
            Optional. Fill this in and we&apos;ll complete the bank boxes on
            your return. Leave it blank and HMRC will arrange your refund
            another way. You can also write it on by hand later.
          </FieldDescription>
          <FieldGroup>
            <TextField
              control={form.control}
              name="bankName"
              label="Name of bank or building society"
              autoComplete="off"
            />
            <TextField
              control={form.control}
              name="accountHolder"
              label="Name of account holder"
              autoComplete="off"
            />
            <TextField
              control={form.control}
              name="sortCode"
              label="Sort code"
              placeholder="6 digits"
              inputMode="numeric"
              autoComplete="off"
            />
            <TextField
              control={form.control}
              name="accountNumber"
              label="Account number"
              placeholder="8 digits"
              inputMode="numeric"
              autoComplete="off"
            />
          </FieldGroup>
        </FieldSet>

        {serverError && (
          <FieldError className="mt-3 font-medium">{serverError}</FieldError>
        )}

        {/* Spinner carries role="status" aria-label="Loading", so while submitting the
            button's accessible name becomes "Loading Preparing…" — announcing the
            pending state on the control they just activated, which is the point. */}
        <Button
          type="submit"
          // `regionRefused` as well as the in-flight guard: the schema rejects it too,
          // but a disabled button says no BEFORE the subbie fills the rest of the form,
          // which is the difference between a refusal and a wasted ten minutes.
          disabled={form.formState.isSubmitting || regionRefused}
          className="w-full mt-5"
        >
          {form.formState.isSubmitting ? (
            <>
              <Spinner />
              Preparing…
            </>
          ) : (
            "Prepare my return"
          )}
        </Button>
        <Button
          type="button"
          variant="subtle-link"
          onClick={onBack}
          className="w-full mt-3"
        >
          Back
        </Button>

        <p className="text-muted-foreground mt-3 text-center text-xs">
          These figures are a preparation aid, not a filed return. Check every
          box against your own records before you file. You can also file free
          at gov.uk.
        </p>
      </form>
    </Form>
  );
}
