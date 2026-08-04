"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Control, useForm } from "react-hook-form";
import { z } from "zod";
import { StatementUploadForm } from "@/components/bank-statements/StatementUploadForm";
import { DeclarationGate } from "@/components/declaration/DeclarationGate";
import { FileHelpIntro } from "@/components/file-help/FileHelpIntro";
import { HmrcBoxGuide } from "@/components/file-help/HmrcBoxGuide";
import { PrepareReturnForm } from "@/components/file-help/PrepareReturnForm";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CONSENT } from "@/config/consent";
import { WEB_CONSENT_STATEMENT } from "@/config/consent-statements";
import { TAX_YEAR, VAT_REGISTRATION_THRESHOLD } from "@/config/tax-rates";
import type { Trade } from "@/config/trades";
import { track } from "@/lib/analytics/track";
import {
  estimateFrom,
  type ResumeFigures,
  readResumeState,
  writeResumeState,
} from "@/lib/calculator/resume";
import { useStepUrl } from "@/lib/calculator/use-step-url";
import { useConsent } from "@/lib/consent/context";
import {
  multiYearBandFor,
  shouldShowLowFigureNudge,
} from "@/lib/engine/calculator";
import type { RefundEstimate } from "@/lib/engine/types";
import { formatGBP, parseMoney } from "@/lib/format";
import { getOrCreateSessionId } from "@/lib/session";

// Shared CTA styling — the chunky, full-width pill the brand uses for primary
// actions (shadcn Button defaults to a compact h-9 rect).
const ctaClass = "mt-5 h-auto w-full rounded-full py-3.5 text-base font-bold";
// Muted, dotted-underline text link used for the secondary "back"/"edit" actions.
const linkClass =
  "mt-3 h-auto w-full p-0 text-sm font-semibold text-muted-foreground underline decoration-dotted underline-offset-4";

// Tax years the subbie can say they're claiming for, most recent first. This is
// CAPTURE-ONLY: it's stored on the lead but never changes the estimate — the engine
// always uses the signed-off current-year (2025/26) rates from config/tax-rates.ts.
// TAX_YEAR (the current, signed-off year) is the first option and the default.
const TAX_YEAR_OPTIONS = [TAX_YEAR, "2024/25", "2023/24", "2022/23"] as const;

/* ------------------------------------------------------------------ */
/* Validation schemas                                                  */
/* ------------------------------------------------------------------ */

// Money fields stay strings in the form (users type "42,000", "£8,400"); zod
// only validates them via parseMoney, and we parse to numbers in onSubmit. This
// keeps parseMoney as the single source of truth for what a valid figure is.
const isMoney = (v: string) => {
  const n = parseMoney(v);
  return n !== null && n >= 0;
};
const optionalMoney = (message: string) =>
  z.string().refine((v) => v.trim() === "" || isMoney(v), { message });

const inputSchema = z
  .object({
    total: z
      .string()
      .refine((v) => v.trim() !== "" && parseMoney(v) !== null, {
        message:
          "Enter the total you were paid before deductions — numbers only.",
      })
      .refine((v) => parseMoney(v) === null || (parseMoney(v) as number) > 0, {
        message: "Total paid must be more than 0.",
      }),
    cis: optionalMoney("CIS tax deducted must be a number (e.g. 8,400)."),
    materials: optionalMoney("Materials must be a number (e.g. 5,000)."),
    expenses: optionalMoney("Yearly expenses must be a number (e.g. 3,500)."),
    // Capital items — CAPTURE ONLY. Validated as money, parsed on submit, and
    // persisted with the lead, but NEVER passed to calculateRefund: capital
    // assets have no single tax treatment, so the engine must not touch them
    // (see onCalculate). No superRefine constraint — assets are unrelated to the
    // labour/materials maths and can legitimately exceed the total paid.
    assetPurchases: optionalMoney(
      "Assets bought must be a number (e.g. 12,000).",
    ),
    assetDisposals: optionalMoney("Assets sold must be a number (e.g. 3,000)."),
  })
  .superRefine((vals, ctx) => {
    // CIS only comes off the labour element, so materials can't exceed the total.
    const total = parseMoney(vals.total);
    const materials = parseMoney(vals.materials);
    if (total !== null && materials !== null && materials > total) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["materials"],
        message: "Materials can't be more than the total you were paid.",
      });
    }
  });

type InputValues = z.infer<typeof inputSchema>;

const captureSchema = z.object({
  name: z.string().trim().min(1, "Please enter your name."),
  mobile: z
    .string()
    .trim()
    .min(1, "Please enter your mobile number.")
    // Allow digits + the usual separators, but require at least 7 actual digits.
    .refine(
      (v) => /^[\d\s()+-]+$/.test(v) && v.replace(/\D/g, "").length >= 7,
      { message: "Please enter a valid mobile number — digits only." },
    ),
  email: z
    .string()
    .trim()
    .min(1, "Please enter your email.")
    .refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), {
      message: "Please enter a valid email address.",
    }),
  consent: z.boolean().refine((v) => v === true, {
    message: "Please tick the box so we can get back to you.",
  }),
  // Optional free-text trade, shown only on the Other calculator. Follow-up
  // metadata only — never blocks submit and never feeds the calculation.
  selfDescribedTrade: z.string().trim().max(80).optional(),
});

type CaptureValues = z.infer<typeof captureSchema>;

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
   * env. Absent/false ⇒ the "prepare my return" CTA and step are not rendered at all.
   */
  paperPostEnabled?: boolean;
}) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  // The submitted figures are the single source of truth for everything downstream:
  // the estimate is DERIVED from them (below), and they're the only thing written to
  // sessionStorage for resume. null until the first successful calculate.
  const [submitted, setSubmitted] = useState<ResumeFigures | null>(null);
  const [ref, setRef] = useState<string | undefined>(undefined);
  // Anonymous session id minted once on first render (client-side). Reused for every
  // event in the calc → capture flow and stamped on the lead so anonymous `calc_done`
  // events can be joined back to the lead. Lazy initializer → runs once.
  const [sessionId] = useState(getOrCreateSessionId);
  // Set once the lead is captured; needed to bind the bank-statement upload step to it.
  const [leadId, setLeadId] = useState<string | null>(null);
  // True once a lead has been captured. Distinct from leadId, which stays null when a
  // capture returns no id (see onCaptured) — the flow still moved past capture, and a
  // restore has to know that.
  const [captured, setCaptured] = useState(false);
  // Which tax year the subbie says they're claiming for. CAPTURE-ONLY — stored on the
  // lead, never fed into the engine. Defaults to the current signed-off year.
  const [taxYear, setTaxYear] = useState<string>(TAX_YEAR);

  // Estimate, DERIVED from the submitted figures rather than held separately. One
  // source of truth means a restored result can't drift from a live one: both go
  // through the same estimateFrom call. The VAT-gate half of `outcome` needs no
  // bound variable — the only places that set `step` to "vat" (onCalculate below,
  // and clampStep's restore path) already gate on `outcome.kind === "vat"` first.
  const outcome = useMemo(
    () =>
      submitted
        ? estimateFrom(submitted, { trade: trade.id, expenseRate })
        : ({ kind: "none" } as const),
    [submitted, trade.id, expenseRate],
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

  // Step state lives in the URL (see use-step-url.ts) so a refresh resumes and Back
  // walks the flow. The context is a getter: popstate reads it long after mount.
  const { step, setStep, restore } = useStepUrl(() => ({
    // The union goes straight through — the clamp decides what it supports.
    outcome,
    captured,
    hasLeadId: leadId !== null,
    paperPostEnabled: paperPostEnabled ?? false,
  }));

  // Page identity for the stored state — the town variant is a different page, so a
  // town's figures must not restore onto the canonical trade page.
  const resumeSlug = town ? `${trade.slug}/${town}` : trade.slug;

  // The input form lives here (not in <InputForm>) so the entered figures
  // survive the result → "edit my numbers" round-trip, which unmounts the form.
  const form = useForm<InputValues>({
    resolver: zodResolver(inputSchema),
    defaultValues: {
      total: "",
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
      setShowAdvanced(stored.showAdvanced);
      setCaptured(stored.captured);
      if (stored.leadId) setLeadId(stored.leadId);
      // So "Edit my numbers" shows what they actually typed, not empty fields.
      form.reset(stored.figures);
    }

    // Built from what we just read, not from render-time state — those setters
    // haven't landed yet. `restore` no-ops when the URL carries no step, and
    // normalises the URL when it carries one we can't honour.
    const rebuilt = stored
      ? estimateFrom(stored.figures, { trade: trade.id, expenseRate })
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
      v: 1,
      slug: resumeSlug,
      figures: submitted,
      taxYear,
      showAdvanced,
      captured,
      leadId: leadId ?? undefined,
    });
  }, [resumeSlug, submitted, taxYear, showAdvanced, captured, leadId]);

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
      total: values.total,
      cis: values.cis,
      materials: values.materials,
      expenses: values.expenses,
      assetPurchases: values.assetPurchases,
      assetDisposals: values.assetDisposals,
    });

    // The same call the derived `outcome` memo makes on the next render. Pure and
    // deterministic, so the figures we track and the figures we render can't disagree.
    const result = estimateFrom(values, { trade: trade.id, expenseRate });

    if (result.kind === "vat") {
      // VAT gate: at or above the registration threshold the subbie is out of scope
      // for a self-serve estimate. Record the gate hit — this segment never reaches
      // calc_done, so without its own event we'd have no visibility of (likely
      // high-value) VAT-registered subbies.
      track(
        "calc_vat_gate",
        {
          product: trade.id,
          source: trade.slug,
          town,
          total: parseMoney(values.total) ?? 0,
        },
        { sessionId },
      );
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
      },
      // Anonymous — no leadId yet; the session id ties this to a later capture.
      { sessionId },
    );
  }

  return (
    <Card className="gap-0 rounded-3xl p-5 shadow-xl shadow-black/10 sm:p-6">
      {step === "input" && (
        <InputForm
          form={form}
          onSubmit={onCalculate}
          showAdvanced={showAdvanced}
          setShowAdvanced={setShowAdvanced}
          trade={trade}
          taxYear={taxYear}
          onTaxYearChange={setTaxYear}
        />
      )}

      {step === "result" && estimate && (
        <ResultView
          estimate={estimate}
          trade={trade}
          taxYear={taxYear}
          assetsEntered={
            assetPurchases !== undefined || assetDisposals !== undefined
          }
          onEdit={() => setStep("input")}
          onWantExact={() => setStep("capture")}
        />
      )}

      {step === "vat" && <VatGateView onEdit={() => setStep("input")} />}

      {step === "capture" && (
        <CaptureForm
          trade={trade}
          town={town}
          refValue={ref}
          sessionId={sessionId}
          taxYear={taxYear}
          // Capture-only capital items, remembered from the input step (undefined
          // if not entered) — sent with the lead, never used in the estimate.
          assetPurchases={assetPurchases}
          assetDisposals={assetDisposals}
          onBack={() => setStep("result")}
          onCaptured={(id) => {
            // `captured` is what a restore reads: the flow moved past capture even
            // when no id came back.
            setCaptured(true);
            setLeadId(id || null);
            // Continue into the concierge bank-statement upload step; if we somehow
            // got no lead id back, skip straight to done (the upload can't be bound).
            setStep(id ? "upload" : "done");
          }}
        />
      )}

      {step === "upload" && leadId && (
        <StatementUploadForm
          leadId={leadId}
          sessionId={sessionId}
          // Both paths end the concierge flow at the "done" screen; capture with no
          // leadId already skipped straight to "done" (see onCaptured), so this
          // block only renders with a lead.
          onDone={() => setStep("done")}
          onSkip={() => setStep("done")}
        />
      )}

      {step === "done" && (
        <DoneView
          trade={trade}
          onFileHelp={() => {
            // Fire from here (not FileHelpIntro): the payload needs trade/town, which the
            // intro component doesn't receive. Mirrors the calc_vat_gate transition —
            // track, then advance. leadId is string | null in state; coalesce for context.
            track(
              "file_help_opened",
              { product: trade.id, source: trade.slug, town },
              { sessionId, leadId: leadId ?? undefined },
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
          sessionId={sessionId}
          onDone={() => setStep("done")}
          onShowBoxGuide={() => {
            // Plain internal event — mirror file_help_opened: trade/town only, NEVER a
            // monetary/tax figure (that's why it's fired here, not in the child).
            track(
              "hmrc_box_guide_opened",
              { product: trade.id, source: trade.slug, town },
              { sessionId, leadId: leadId ?? undefined },
            );
            setStep("box_guide");
          }}
          // The prepare-and-post CTA is offered ONLY when the flow is enabled AND we hold real
          // expenses: the generator needs the subbie's actual total expenses, and Aaron's rule
          // forbids the trade-average default feeding a filing return (see config/hmrc-boxes.ts /
          // deriveSa103sValues). Undefined otherwise, so the CTA stays dark.
          onPrepareReturn={
            paperPostEnabled && estimate && !estimate.expensesWereDefaulted
              ? () => {
                  // Bare internal event — trade/town only, NEVER a monetary/tax/personal figure.
                  track(
                    "prepared_return_opened",
                    { product: trade.id, source: trade.slug, town },
                    { sessionId, leadId: leadId ?? undefined },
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
              intro="Please confirm each of these. All four are required before we prepare your return to print and post."
              ctaLabel="Confirm and continue"
              leadId={leadId ?? undefined}
              product={trade.id}
              source={trade.slug}
              onConfirmed={() => setStep("prepare_return")}
            />
            <Button
              type="button"
              variant="link"
              onClick={() => setStep("file_help")}
              className="mt-3 h-auto w-full p-0 text-sm font-semibold text-muted-foreground underline decoration-dotted underline-offset-4"
            >
              Back
            </Button>
          </>
        )}

      {/* Prepare-and-post PII step. Triple-guarded (gate prop + non-null estimate + real expenses)
          so it is unreachable in production even if the step were forced: the CTA that sets it
          is dark, and this block renders nothing when paperPostEnabled is off. Figures are derived
          from the estimate the SAME way the box guide does — total allowable expenses folded into
          one figure as turnover − net profit (valid only because expenses weren't defaulted). */}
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
            }}
            taxYear={taxYear}
            // Default for SA103S box 1 "Description of business". `trade.name` is lower-case
            // by contract, so capitalise it for the form; the field stays editable because the
            // generic "other" trade would otherwise describe everyone as "Subcontractor".
            businessDescription={
              trade.name.charAt(0).toUpperCase() + trade.name.slice(1)
            }
            onBack={() => setStep("file_help")}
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

/* ------------------------------------------------------------------ */
/* Screen 2a — inputs                                                  */
/* ------------------------------------------------------------------ */

function InputForm({
  form,
  onSubmit,
  showAdvanced,
  setShowAdvanced,
  trade,
  taxYear,
  onTaxYearChange,
}: {
  form: ReturnType<typeof useForm<InputValues>>;
  onSubmit: (values: InputValues) => void;
  showAdvanced: boolean;
  setShowAdvanced: (v: boolean) => void;
  trade: Trade;
  /** Chosen tax year (capture-only; never affects the calculation). */
  taxYear: string;
  onTaxYearChange: (year: string) => void;
}) {
  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <h2 className="text-2xl font-bold">Your CIS refund estimate</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Just one figure to start. The rest we estimate from {trade.name}{" "}
          averages.
        </p>

        <MoneyField
          control={form.control}
          name="total"
          label="Total paid to you this year, before deductions"
          hint="£"
          placeholder="e.g. 42,000"
          itemClassName="mt-4"
          inputClassName="h-12 text-lg md:text-lg"
          autoFocus
        />

        {/* Capture-only tax-year selector. Held as lifted state on the container and
            stored on the lead — it never changes the estimate (see onCalculate /
            calculateRefund, which always use the signed-off current-year rates). Kept
            out of react-hook-form / inputSchema, which are money-string specific. */}
        <div className="mt-4 grid gap-1.5">
          <label htmlFor="tax-year" className="text-sm font-semibold">
            Which tax year are you claiming for?
          </label>
          <Select
            value={taxYear}
            onValueChange={(value) => onTaxYearChange(value ?? "")}
          >
            <SelectTrigger id="tax-year" className="h-11 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TAX_YEAR_OPTIONS.map((year) => (
                <SelectItem key={year} value={year}>
                  {year}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Button
          type="button"
          variant="link"
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="mt-3 h-auto p-0 text-sm font-semibold text-muted-foreground underline decoration-dotted underline-offset-4"
        >
          {showAdvanced ? "Hide" : "Know your numbers? Add them"}
        </Button>

        {showAdvanced && (
          <div className="mt-3 grid gap-3">
            <MoneyField
              control={form.control}
              name="cis"
              label="CIS tax already deducted"
              hint="optional — we assume 20%"
              placeholder="e.g. 8,400"
              inputClassName="h-11"
            />
            <MoneyField
              control={form.control}
              name="materials"
              label="Materials in that total"
              hint="optional — CIS isn't charged on materials"
              placeholder="e.g. 5,000"
              inputClassName="h-11"
            />
            <MoneyField
              control={form.control}
              name="expenses"
              label="Your yearly expenses"
              hint="optional — we use a trade average"
              placeholder="tools, travel, gear…"
              inputClassName="h-11"
            />
            {/* Capital items — recorded for the accountant, NOT used in the
                estimate. Their tax treatment (AIA, written-down value, …) has no
                single rule, so we capture the raw figures and leave the treatment
                to a human. */}
            <MoneyField
              control={form.control}
              name="assetPurchases"
              label="Assets bought this year — van, large tools (optional)"
              hint="optional — recorded for your accountant, not used here"
              placeholder="e.g. 12,000"
              inputClassName="h-11"
            />
            <MoneyField
              control={form.control}
              name="assetDisposals"
              label="Assets sold this year (optional)"
              hint="optional — recorded for your accountant, not used here"
              placeholder="e.g. 3,000"
              inputClassName="h-11"
            />
          </div>
        )}

        <Button type="submit" className={ctaClass}>
          See my estimate →
        </Button>

        <p className="text-muted-foreground mt-3 text-center text-xs">
          Not a guarantee. You can also claim free at gov.uk.
        </p>
      </form>
    </Form>
  );
}

/* ------------------------------------------------------------------ */
/* Screen 2b — result range                                            */
/* ------------------------------------------------------------------ */

function ResultView({
  estimate,
  trade,
  taxYear,
  assetsEntered,
  onEdit,
  onWantExact,
}: {
  estimate: RefundEstimate;
  trade: Trade;
  /** Chosen tax year, to caveat the estimate when it isn't the current (2025/26) year. */
  taxYear: string;
  /** True if the subbie entered an asset purchase/disposal — shows the note that
   *  those figures are recorded for the accountant but not in this estimate. */
  assetsEntered: boolean;
  onEdit: () => void;
  onWantExact: () => void;
}) {
  const { low, high, noRefundDue, breakdown } = estimate;
  // Illustrative 3–4 year total, derived from the single-year range. Null (and so
  // not rendered) when disabled in config or when there's no single-year refund.
  const band = multiYearBandFor(low, high);
  // Soft, honest steer when the single-year figure is low — never hides the
  // estimate; config decides the threshold/basis (see lowFigureNudge).
  const showNudge = shouldShowLowFigureNudge(low, high);

  return (
    <div>
      <span className="text-muted-foreground text-xs font-semibold uppercase tracking-widest">
        {estimate.disclaimer}
      </span>

      {noRefundDue ? (
        <>
          <h2 className="mt-2 text-2xl font-bold">
            No refund showing on these figures
          </h2>
          <p className="text-muted-foreground mt-2 text-sm">
            Based on what you entered, your CIS deductions roughly match the tax
            due — so there may be little or nothing to reclaim. Real expenses
            often change this. Want us to check properly?
          </p>
        </>
      ) : (
        <>
          <h2 className="text-muted-foreground mt-2 text-sm font-semibold">
            You could be owed around
          </h2>
          <p className="mt-1 text-4xl font-bold tracking-tight sm:text-5xl">
            {formatGBP(low)} <span className="text-muted-foreground">–</span>{" "}
            {formatGBP(high)}
          </p>
          {band && (
            <p className="text-muted-foreground mt-3 text-sm">
              Most CIS subbies claim 3–4 years back. If your other years look
              similar, that&rsquo;s roughly{" "}
              <span className="text-foreground font-semibold">
                {formatGBP(band.low)}–{formatGBP(band.high)}
              </span>{" "}
              in total — we work out each year separately on your real figures.
            </p>
          )}
          {showNudge && (
            <p className="text-muted-foreground mt-3 text-sm">
              At this level, once our fee comes off, the gain may be small —
              it&rsquo;s your call. The figure above is free and yours to check.
            </p>
          )}
        </>
      )}

      <dl className="bg-muted mt-5 grid grid-cols-2 gap-3 rounded-2xl p-4 text-sm">
        <Row
          label="Income used"
          value={formatGBP(breakdown.totalPaidBeforeDeductions)}
        />
        {breakdown.materials > 0 && (
          <Row
            label="Materials (no CIS)"
            value={formatGBP(breakdown.materials)}
          />
        )}
        <Row label="Expenses" value={formatGBP(breakdown.expenses)} />
        <Row label="Taxable profit" value={formatGBP(breakdown.profit)} />
        <Row label="Tax + NIC due" value={formatGBP(breakdown.taxDue)} />
        <Row label="CIS deducted" value={formatGBP(breakdown.cisDeducted)} />
        <Row
          label="Est. refund"
          value={formatGBP(Math.max(0, breakdown.refund))}
        />
      </dl>

      <p className="text-muted-foreground mt-3 text-xs">
        These figures are an estimate based on the information you provided —
        not a filed tax return.
      </p>

      {(estimate.expensesWereDefaulted || estimate.cisWasDefaulted) && (
        <p className="text-muted-foreground mt-3 text-xs">
          {estimate.expensesWereDefaulted &&
            `Expenses estimated using a ${trade.name} average. `}
          {estimate.cisWasDefaulted && "CIS assumed at the standard 20%. "}
          Add your real figures for a tighter estimate.
        </p>
      )}

      <p className="text-muted-foreground mt-3 text-xs">
        This estimate is based only on the figures you&rsquo;ve entered and
        assumes no other personal circumstances apply. Things like the Marriage
        Allowance, other income, a pension or a student loan can change the
        final figure, and we&rsquo;ve not adjusted for any because you&rsquo;ve
        not told us about them. If any apply to you, your actual refund may
        differ.
      </p>

      {/* The engine only holds the signed-off current-year (2025/26) rates, so an
          earlier claim year is estimated on those as a guide. Be honest about it;
          when the chosen year IS the current year, no caveat is needed. */}
      {taxYear !== TAX_YEAR && (
        <p className="text-muted-foreground mt-3 text-xs">
          This estimate is calculated using current-year ({TAX_YEAR}) rates as a
          guide. Your exact figure for {taxYear} will be confirmed on that
          year&rsquo;s rates.
        </p>
      )}

      {assetsEntered && (
        <p className="text-muted-foreground mt-3 text-xs">
          We&rsquo;ve recorded your asset purchases/disposals for your
          accountant. They&rsquo;re not reflected in this estimate — capital
          items (e.g. the Annual Investment Allowance) are handled case by case.
        </p>
      )}

      <Button onClick={onWantExact} className={ctaClass}>
        Want the exact figure? →
      </Button>
      <Button variant="link" onClick={onEdit} className={linkClass}>
        Edit my numbers
      </Button>

      <p className="text-muted-foreground mt-3 text-center text-xs">
        Not a guarantee. You can also claim free at gov.uk.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* VAT gate — out of scope for a self-serve estimate                   */
/* ------------------------------------------------------------------ */

// Shown when the entered total is at/above the VAT-registration threshold: these
// subbies are out of scope for the estimator, so we surface a "speak to us"
// message instead of a refund range. No engine call, no calc_done event.
function VatGateView({ onEdit }: { onEdit: () => void }) {
  return (
    <div>
      <span className="text-muted-foreground text-xs font-semibold uppercase tracking-widest">
        Let&rsquo;s talk
      </span>
      <h2 className="mt-2 text-2xl font-bold">This one needs a human</h2>
      <p className="text-muted-foreground mt-2 text-sm">
        At {formatGBP(VAT_REGISTRATION_THRESHOLD)} or more you&rsquo;re into
        VAT-registration territory, so a quick estimate won&rsquo;t do your
        situation justice. Get in touch and we&rsquo;ll work it out with you
        properly.
      </p>

      <Button variant="link" onClick={onEdit} className={linkClass}>
        Edit my numbers
      </Button>

      <p className="text-muted-foreground mt-3 text-center text-xs">
        Not a guarantee. You can also claim free at gov.uk.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Screen 3 — lead capture                                             */
/* ------------------------------------------------------------------ */

function CaptureForm({
  trade,
  town,
  refValue,
  sessionId,
  taxYear,
  assetPurchases,
  assetDisposals,
  onBack,
  onCaptured,
}: {
  trade: Trade;
  town?: string;
  refValue?: string;
  sessionId: string;
  /** Chosen tax year, persisted on the lead (capture-only; never affects the estimate). */
  taxYear: string;
  /** Capture-only capital items from the input step; sent with the lead if set. */
  assetPurchases?: number;
  assetDisposals?: number;
  onBack: () => void;
  /** Called with the new lead id so the caller can bind the follow-on upload step. */
  onCaptured: (leadId: string) => void;
}) {
  const form = useForm<CaptureValues>({
    resolver: zodResolver(captureSchema),
    defaultValues: {
      name: "",
      mobile: "",
      email: "",
      consent: false,
      selfDescribedTrade: "",
    },
  });
  // Server/network failures aren't field-level — surfaced above the button.
  const [serverError, setServerError] = useState<string | null>(null);
  // Cookie-consent for analytics/ads — gates the Meta Pixel Lead event below.
  // Distinct from the form's marketing-consent checkbox (`values.consent`).
  const { analyticsGranted } = useConsent();
  // Gate the submit button on the consent checkbox (UK GDPR — no pre-ticking,
  // and the consent action must be deliberate). zod also re-validates consent on
  // submit, so bypassing the disabled state still can't post without consent.
  const consentGiven = form.watch("consent");

  async function onSubmit(values: CaptureValues) {
    setServerError(null);

    let result: { ok: boolean; id?: string; error?: string };
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product: trade.id,
          source: trade.slug,
          name: values.name,
          mobile: values.mobile,
          email: values.email,
          consent: values.consent,
          ref: refValue,
          // Stamped onto the lead so anonymous calc_done events join back to it.
          sessionId,
          // Only ever set on the Other calculator (field hidden elsewhere); optional.
          selfDescribedTrade: values.selfDescribedTrade,
          // Capture-only: which tax year the subbie is claiming for. Never affects
          // the estimate (always computed on the signed-off 2025/26 rates).
          taxYear,
          // Capture-only capital items; omitted from JSON when undefined. Never
          // used in the estimate — stored for the accountant's case-by-case call.
          assetPurchases,
          assetDisposals,
        }),
      });
      result = await res.json();
    } catch {
      result = { ok: false, error: "Network error. Please try again." };
    }

    if (!result.ok) {
      setServerError(result.error ?? "Something went wrong. Please try again.");
      return;
    }

    track(
      "lead_captured",
      {
        product: trade.id,
        source: trade.slug,
        town,
        ref: refValue,
        // Present only for Other leads who typed a trade; omitted otherwise.
        selfDescribedTrade: values.selfDescribedTrade || undefined,
        // Which tax year the subbie is claiming for (capture-only metadata).
        taxYear,
      },
      // Now we know the lead — link the event to it and the same session.
      { sessionId, leadId: result.id },
    );

    // Meta Pixel Lead — fires ONLY with analytics/ads consent and ONLY after the
    // lead is persisted (this success branch). Bare event: never send refund,
    // income, CIS or any monetary/tax figure. No consent ⇒ don't fire, don't
    // queue. `window.fbq` exists only once MetaPixel has loaded (same gate).
    if (analyticsGranted) {
      window.fbq?.("track", CONSENT.LEAD_EVENT);
    }

    // Hand the new lead id up so the caller can bind the bank-statement upload step.
    onCaptured(result.id ?? "");
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <h2 className="text-2xl font-bold">Want the exact figure?</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Leave your details and we&apos;ll confirm exactly what you&apos;re
          owed — flat fee from £99.
        </p>

        <div className="mt-4 grid gap-3">
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Input
                    placeholder="Full name"
                    autoComplete="name"
                    className="h-11"
                    aria-label="Full name"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="mobile"
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Input
                    placeholder="Mobile number"
                    inputMode="tel"
                    autoComplete="tel"
                    className="h-11"
                    aria-label="Mobile number"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Input
                    placeholder="Email"
                    inputMode="email"
                    autoComplete="email"
                    className="h-11"
                    aria-label="Email"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          {/* Other calculator only: capture what the subbie actually does so we
              know their real trade for follow-up. Optional; never affects the
              calculation. Named trades already know the trade, so it's hidden. */}
          {trade.id === "other" && (
            <FormField
              control={form.control}
              name="selfDescribedTrade"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Input
                      placeholder="What's your trade? (optional)"
                      autoComplete="off"
                      maxLength={80}
                      className="h-11"
                      aria-label="What's your trade?"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}
        </div>

        <FormField
          control={form.control}
          name="consent"
          render={({ field }) => (
            <FormItem className="mt-4">
              <div className="flex items-start gap-3">
                <FormControl>
                  <Checkbox
                    className="mt-0.5"
                    checked={field.value}
                    onCheckedChange={(v) => field.onChange(v === true)}
                  />
                </FormControl>
                <FormLabel className="text-muted-foreground text-sm font-normal leading-snug">
                  {/* Rendered from config so the exact wording is versioned: the lead row
                      records WEB_CONSENT_STATEMENT.version, so a future rewrite (the copy
                      is still awaiting legal sign-off) can't retroactively change what
                      past consents meant. */}
                  {WEB_CONSENT_STATEMENT.text}
                </FormLabel>
              </div>
              <FormMessage />
            </FormItem>
          )}
        />

        {serverError && (
          <p className="text-destructive mt-3 text-sm font-medium">
            {serverError}
          </p>
        )}

        <Button
          type="submit"
          disabled={form.formState.isSubmitting || !consentGiven}
          className={ctaClass}
        >
          {form.formState.isSubmitting ? "Sending…" : "Send me my exact figure"}
        </Button>
        <Button
          type="button"
          variant="link"
          onClick={onBack}
          className={linkClass}
        >
          Back to my estimate
        </Button>
      </form>
    </Form>
  );
}

function DoneView({
  trade,
  onFileHelp,
}: {
  trade: Trade;
  /** Opt into the (future) guided HMRC self-assessment help step. */
  onFileHelp: () => void;
}) {
  return (
    <div className="text-center">
      <div className="bg-primary text-primary-foreground mx-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl">
        ✓
      </div>
      <h2 className="mt-4 text-2xl font-bold">You&apos;re on the list</h2>
      <p className="text-muted-foreground mt-2 text-sm">
        We&apos;ll be in touch to confirm exactly what you&apos;re owed as a{" "}
        {trade.name}. Keep your CIS statements handy — they speed things up. If
        you don&apos;t hear from us, check your spam folder.
      </p>

      <Button variant="link" onClick={onFileHelp} className={linkClass}>
        Help me file my return →
      </Button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Small shared bits                                                   */
/* ------------------------------------------------------------------ */

// A labelled money input wired to react-hook-form, with the label/hint row and
// per-field validation message. Used for all four calculator figures.
function MoneyField({
  control,
  name,
  label,
  hint,
  placeholder,
  itemClassName,
  inputClassName,
  autoFocus,
}: {
  control: Control<InputValues>;
  name: keyof InputValues;
  label: string;
  hint?: string;
  placeholder: string;
  itemClassName?: string;
  inputClassName?: string;
  autoFocus?: boolean;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={itemClassName}>
          <FormLabel className="flex w-full items-baseline justify-between font-semibold">
            <span>{label}</span>
            {hint && (
              <span className="text-muted-foreground font-normal">{hint}</span>
            )}
          </FormLabel>
          <FormControl>
            <Input
              inputMode="decimal"
              autoFocus={autoFocus}
              placeholder={placeholder}
              className={inputClassName}
              {...field}
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  );
}
