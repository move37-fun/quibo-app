"use client";

import { useEffect, useMemo, useState } from "react";
import { calculateRefund } from "@/lib/engine/calculator";
import type { RefundEstimate } from "@/lib/engine/types";
import { track } from "@/lib/analytics/track";
import { formatGBP, parseMoney } from "@/lib/format";
import type { Trade } from "@/config/trades";

type Step = "input" | "result" | "capture" | "done";

export function Calculator({ trade }: { trade: Trade }) {
  const [step, setStep] = useState<Step>("input");
  const [total, setTotal] = useState("");
  const [cis, setCis] = useState("");
  const [materials, setMaterials] = useState("");
  const [expenses, setExpenses] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<RefundEstimate | null>(null);
  const [ref, setRef] = useState<string | undefined>(undefined);

  // Capture ?ref= from the URL once on mount (no Suspense boundary needed).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const r = new URLSearchParams(window.location.search).get("ref");
    if (r) setRef(r);
  }, []);

  const parsedTotal = useMemo(() => parseMoney(total), [total]);

  function onCalculate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    // Total is required and must be a positive number. parseMoney returns null
    // for empty *or* non-numeric input, so a blank field and "abc" both land here.
    if (total.trim() === "" || parsedTotal === null) {
      setError("Enter the total you were paid before deductions — numbers only.");
      return;
    }
    if (parsedTotal <= 0) {
      setError("Total paid must be more than 0.");
      return;
    }

    // CIS and expenses are optional, but if filled they must be valid numbers —
    // otherwise the engine would silently ignore the typo'd text and use a default.
    const parsedCis = parseMoney(cis);
    if (cis.trim() !== "" && (parsedCis === null || parsedCis < 0)) {
      setError("CIS tax deducted must be a number (e.g. 8,400).");
      return;
    }
    const parsedExpenses = parseMoney(expenses);
    if (expenses.trim() !== "" && (parsedExpenses === null || parsedExpenses < 0)) {
      setError("Yearly expenses must be a number (e.g. 3,500).");
      return;
    }
    // Materials must be a valid number if filled, and can't exceed the total —
    // CIS only comes off the labour element, so materials > total is nonsensical.
    const parsedMaterials = parseMoney(materials);
    if (materials.trim() !== "" && (parsedMaterials === null || parsedMaterials < 0)) {
      setError("Materials must be a number (e.g. 5,000).");
      return;
    }
    if (parsedMaterials !== null && parsedMaterials > parsedTotal) {
      setError("Materials can't be more than the total you were paid.");
      return;
    }

    const result = calculateRefund({
      totalPaidBeforeDeductions: parsedTotal,
      cisDeducted: parsedCis ?? undefined,
      materials: parsedMaterials ?? undefined,
      annualExpenses: parsedExpenses ?? undefined,
      trade: trade.id,
    });

    setEstimate(result);
    setStep("result");

    track("calc_done", {
      product: trade.id,
      source: trade.slug,
      total: result.breakdown.totalPaidBeforeDeductions,
      low: result.low,
      central: result.central,
      high: result.high,
      noRefundDue: result.noRefundDue,
    });
  }

  return (
    <div className="tb-card p-5 shadow-xl shadow-black/10 ring-1 ring-[var(--color-border)] sm:p-6">
      {step === "input" && (
        <InputForm
          total={total}
          setTotal={setTotal}
          cis={cis}
          setCis={setCis}
          materials={materials}
          setMaterials={setMaterials}
          expenses={expenses}
          setExpenses={setExpenses}
          showAdvanced={showAdvanced}
          setShowAdvanced={setShowAdvanced}
          error={error}
          onSubmit={onCalculate}
          trade={trade}
        />
      )}

      {step === "result" && estimate && (
        <ResultView
          estimate={estimate}
          trade={trade}
          onEdit={() => setStep("input")}
          onWantExact={() => setStep("capture")}
        />
      )}

      {step === "capture" && (
        <CaptureForm
          trade={trade}
          refValue={ref}
          onBack={() => setStep("result")}
          onCaptured={() => setStep("done")}
        />
      )}

      {step === "done" && <DoneView trade={trade} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Screen 2a — inputs                                                  */
/* ------------------------------------------------------------------ */

function InputForm(props: {
  total: string;
  setTotal: (v: string) => void;
  cis: string;
  setCis: (v: string) => void;
  materials: string;
  setMaterials: (v: string) => void;
  expenses: string;
  setExpenses: (v: string) => void;
  showAdvanced: boolean;
  setShowAdvanced: (v: boolean) => void;
  error: string | null;
  onSubmit: (e: React.FormEvent) => void;
  trade: Trade;
}) {
  return (
    <form onSubmit={props.onSubmit} className="text-[var(--color-ink)]">
      <h2 className="text-2xl font-bold">Your CIS refund estimate</h2>
      <p className="mt-1 text-sm text-[var(--color-slate)]">
        Just one figure to start. The rest we estimate from {props.trade.name}{" "}
        averages.
      </p>

      <Field label="Total paid to you this year, before deductions" hint="£">
        <input
          inputMode="decimal"
          autoFocus
          value={props.total}
          onChange={(e) => props.setTotal(e.target.value)}
          placeholder="e.g. 42,000"
          className="tb-input w-full px-3 py-3 text-lg"
          aria-label="Total paid before deductions"
        />
      </Field>

      <button
        type="button"
        onClick={() => props.setShowAdvanced(!props.showAdvanced)}
        className="mt-3 text-sm font-semibold text-[var(--color-slate)] underline decoration-dotted underline-offset-4"
      >
        {props.showAdvanced ? "Hide" : "Know your numbers? Add them"}
      </button>

      {props.showAdvanced && (
        <div className="mt-3 grid gap-3">
          <Field
            label="CIS tax already deducted"
            hint="optional — we assume 20%"
          >
            <input
              inputMode="decimal"
              value={props.cis}
              onChange={(e) => props.setCis(e.target.value)}
              placeholder="e.g. 8,400"
              className="tb-input w-full px-3 py-2.5"
              aria-label="CIS tax deducted"
            />
          </Field>
          <Field
            label="Materials in that total"
            hint="optional — CIS isn't charged on materials"
          >
            <input
              inputMode="decimal"
              value={props.materials}
              onChange={(e) => props.setMaterials(e.target.value)}
              placeholder="e.g. 5,000"
              className="tb-input w-full px-3 py-2.5"
              aria-label="Materials in the total"
            />
          </Field>
          <Field
            label="Your yearly expenses"
            hint="optional — we use a trade average"
          >
            <input
              inputMode="decimal"
              value={props.expenses}
              onChange={(e) => props.setExpenses(e.target.value)}
              placeholder="tools, travel, gear…"
              className="tb-input w-full px-3 py-2.5"
              aria-label="Annual expenses"
            />
          </Field>
        </div>
      )}

      {props.error && (
        <p className="mt-3 text-sm font-medium text-[var(--color-error)]">
          {props.error}
        </p>
      )}

      <button type="submit" className="tb-btn mt-5 w-full px-5 py-3.5 text-base">
        See my estimate →
      </button>

      <p className="mt-3 text-center text-xs text-[var(--color-slate)]">
        Not a guarantee. You can also claim free at gov.uk.
      </p>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Screen 2b — result range                                            */
/* ------------------------------------------------------------------ */

function ResultView({
  estimate,
  trade,
  onEdit,
  onWantExact,
}: {
  estimate: RefundEstimate;
  trade: Trade;
  onEdit: () => void;
  onWantExact: () => void;
}) {
  const { low, high, noRefundDue, breakdown } = estimate;

  return (
    <div className="text-[var(--color-ink)]">
      <span className="text-xs font-semibold uppercase tracking-widest text-[var(--color-slate)]">
        {estimate.disclaimer}
      </span>

      {noRefundDue ? (
        <>
          <h2 className="mt-2 text-2xl font-bold">
            No refund showing on these figures
          </h2>
          <p className="mt-2 text-sm text-[var(--color-slate)]">
            Based on what you entered, your CIS deductions roughly match the tax
            due — so there may be little or nothing to reclaim. Real expenses
            often change this. Want us to check properly?
          </p>
        </>
      ) : (
        <>
          <h2 className="mt-2 text-sm font-semibold text-[var(--color-slate)]">
            You could be owed around
          </h2>
          <p className="mt-1 text-4xl font-bold tracking-tight sm:text-5xl">
            {formatGBP(low)}{" "}
            <span className="text-[var(--color-slate)]">–</span>{" "}
            {formatGBP(high)}
          </p>
        </>
      )}

      <dl className="mt-5 grid grid-cols-2 gap-3 rounded-2xl bg-[var(--color-paper-dim)] p-4 text-sm">
        <Row label="Income used" value={formatGBP(breakdown.totalPaidBeforeDeductions)} />
        {breakdown.materials > 0 && (
          <Row label="Materials (no CIS)" value={formatGBP(breakdown.materials)} />
        )}
        <Row label="Expenses" value={formatGBP(breakdown.expenses)} />
        <Row label="Taxable profit" value={formatGBP(breakdown.profit)} />
        <Row label="Tax + NIC due" value={formatGBP(breakdown.taxDue)} />
        <Row label="CIS deducted" value={formatGBP(breakdown.cisDeducted)} />
        <Row label="Est. refund" value={formatGBP(Math.max(0, breakdown.refund))} />
      </dl>

      {(estimate.expensesWereDefaulted || estimate.cisWasDefaulted) && (
        <p className="mt-3 text-xs text-[var(--color-slate)]">
          {estimate.expensesWereDefaulted &&
            `Expenses estimated using a ${trade.name} average. `}
          {estimate.cisWasDefaulted && "CIS assumed at the standard 20%. "}
          Add your real figures for a tighter estimate.
        </p>
      )}

      <button
        onClick={onWantExact}
        className="tb-btn mt-5 w-full px-5 py-3.5 text-base"
      >
        Want the exact figure? →
      </button>
      <button
        onClick={onEdit}
        className="mt-3 w-full text-sm font-semibold text-[var(--color-slate)] underline decoration-dotted underline-offset-4"
      >
        Edit my numbers
      </button>

      <p className="mt-3 text-center text-xs text-[var(--color-slate)]">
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
  refValue,
  onBack,
  onCaptured,
}: {
  trade: Trade;
  refValue?: string;
  onBack: () => void;
  onCaptured: () => void;
}) {
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!name.trim() || !mobile.trim() || !email.trim()) {
      setError("Please fill in your name, mobile and email.");
      return;
    }
    // Mobile must be a phone number, not free text — allow digits and the usual
    // separators (spaces, +, -, ()) but require at least 7 actual digits.
    if (!/^[\d\s()+-]+$/.test(mobile.trim()) || mobile.replace(/\D/g, "").length < 7) {
      setError("Please enter a valid mobile number — digits only.");
      return;
    }
    if (!consent) {
      setError("Please tick the box so we can get back to you.");
      return;
    }

    setSubmitting(true);
    let result: { ok: boolean; id?: string; error?: string };
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product: trade.id,
          source: trade.slug,
          name: name.trim(),
          mobile: mobile.trim(),
          email: email.trim(),
          consent,
          ref: refValue,
        }),
      });
      result = await res.json();
    } catch {
      result = { ok: false, error: "Network error. Please try again." };
    }
    setSubmitting(false);

    if (!result.ok) {
      setError(result.error ?? "Something went wrong. Please try again.");
      return;
    }

    track("lead_captured", {
      product: trade.id,
      source: trade.slug,
      ref: refValue,
      leadId: result.id,
    });

    onCaptured();
  }

  return (
    <form onSubmit={onSubmit} className="text-[var(--color-ink)]">
      <h2 className="text-2xl font-bold">Want the exact figure?</h2>
      <p className="mt-1 text-sm text-[var(--color-slate)]">
        Leave your details and we&apos;ll confirm exactly what you&apos;re owed —
        flat fee, never a cut.
      </p>

      <div className="mt-4 grid gap-3">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Full name"
          autoComplete="name"
          className="tb-input w-full px-3 py-3"
          aria-label="Full name"
        />
        <input
          value={mobile}
          onChange={(e) => setMobile(e.target.value)}
          placeholder="Mobile number"
          inputMode="tel"
          autoComplete="tel"
          className="tb-input w-full px-3 py-3"
          aria-label="Mobile number"
        />
        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email"
          inputMode="email"
          autoComplete="email"
          className="tb-input w-full px-3 py-3"
          aria-label="Email"
        />
      </div>

      <label className="mt-4 flex items-start gap-3 text-sm text-[var(--color-slate)]">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="mt-0.5 h-5 w-5 accent-[var(--accent)]"
        />
        <span>
          I&apos;m happy for Quibo to contact me about my refund. No spam, no
          sharing your details.
        </span>
      </label>

      {error && (
        <p className="mt-3 text-sm font-medium text-[var(--color-error)]">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="tb-btn mt-5 w-full px-5 py-3.5 text-base"
      >
        {submitting ? "Sending…" : "Send me my exact figure"}
      </button>
      <button
        type="button"
        onClick={onBack}
        className="mt-3 w-full text-sm font-semibold text-[var(--color-slate)] underline decoration-dotted underline-offset-4"
      >
        Back to my estimate
      </button>
    </form>
  );
}

function DoneView({ trade }: { trade: Trade }) {
  return (
    <div className="text-center text-[var(--color-ink)]">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--accent)] text-2xl text-[var(--accent-ink)]">
        ✓
      </div>
      <h2 className="mt-4 text-2xl font-bold">You&apos;re on the list</h2>
      <p className="mt-2 text-sm text-[var(--color-slate)]">
        We&apos;ll be in touch to confirm exactly what you&apos;re owed as a{" "}
        {trade.name}. Keep your CIS statements handy — they speed things up.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Small shared bits                                                   */
/* ------------------------------------------------------------------ */

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="mt-4 block">
      <span className="mb-1.5 flex items-baseline justify-between text-sm font-semibold text-[var(--color-ink)]">
        {label}
        {hint && (
          <span className="font-normal text-[var(--color-slate)]">{hint}</span>
        )}
      </span>
      {children}
    </label>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-[var(--color-slate)]">{label}</dt>
      <dd className="font-semibold text-[var(--color-ink)]">{value}</dd>
    </div>
  );
}
