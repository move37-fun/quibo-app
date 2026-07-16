"use client";

/**
 * Box-by-box HMRC SA103S assist (client island) — reached from FileHelpIntro via its
 * "Show me which boxes to fill" CTA. It shows the subbie which figure from their
 * estimate goes in which numbered box of the HMRC SA103S (Self-employment, short)
 * form, with a copy button per box, so they can fill in the real HMRC online form
 * themselves. This keeps Quibo software-not-agent: we tell them what to type, we
 * never submit anything, and we collect NO new PII — every value comes from the
 * estimate the engine already produced (estimate.breakdown).
 *
 * The box NUMBERS come from config/hmrc-boxes.ts, which is behind the Aaron-owned
 * `HMRC_BOXES_SIGNED_OFF` gate. While that gate is false the numbers are provisional,
 * so each row shows a "box number to be confirmed" state and a prominent notice — the
 * page must never imply the mapping is HMRC-verified.
 *
 * Mirrors the success-panel layout used by FileHelpIntro / DeclarationGate (tb-mark
 * chip + heading + muted copy) so it stays in the existing design language.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatGBP } from "@/lib/format";
import type { RefundEstimate } from "@/lib/engine/types";
import {
  HMRC_BOXES_SIGNED_OFF,
  SA103S_BOX_MAP,
  deriveSa103sValues,
  type Sa103sBox,
  type Sa103sBoxValue,
} from "@/config/hmrc-boxes";

// Official HMRC SA103S landing page — plain text/URL, not a fabricated deep link.
const HMRC_SA103S_URL =
  "https://www.gov.uk/government/publications/self-assessment-self-employment-short-sa103s";

// Muted, dotted-underline secondary link — same treatment as FileHelpIntro's Back.
const linkClass =
  "mt-6 h-auto w-full p-0 text-sm font-semibold text-muted-foreground underline decoration-dotted underline-offset-4";

export function HmrcBoxGuide({
  estimate,
  taxYear,
  onBack,
}: {
  estimate: RefundEstimate;
  /** Which tax year the subbie said they're claiming for — for the framing copy. */
  taxYear: string;
  /** Return to the FileHelpIntro step. */
  onBack: () => void;
}) {
  return (
    <div>
      <div className="text-center">
        <span className="tb-mark mx-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl font-bold">
          📋
        </span>
        <h2 className="mt-4 text-2xl font-bold">Which box gets which figure</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          Filing your own {taxYear} return? Here&apos;s where each figure from your
          estimate goes on the HMRC SA103S (self-employment, short) form. Copy each
          one across — you stay in control and file it yourself.
        </p>
      </div>

      {/* Estimate framing — reuse the engine's own disclaimer so it can't drift. */}
      <p className="text-muted-foreground mt-4 text-center text-xs font-semibold uppercase tracking-widest">
        {estimate.disclaimer}
      </p>

      {/* While the mapping isn't signed off, be explicit that the box NUMBERS are
          provisional — never let the page imply HMRC has verified them. */}
      {!HMRC_BOXES_SIGNED_OFF && (
        <div className="border-border bg-muted mt-4 rounded-2xl border p-4 text-sm">
          <p className="font-semibold">We&apos;re still finalising the box numbers.</p>
          <p className="text-muted-foreground mt-1">
            The figures below are yours to use, but check each one against the box
            labels on your own SA103S form before you enter it — the box numbers
            here are being confirmed and aren&apos;t final yet.
          </p>
        </div>
      )}

      <ul className="mt-5 grid gap-3">
        {(() => {
          // Derive every box's whole-pound value once (pure, unit-tested in
          // config/hmrc-boxes.test.ts), then render a row per box.
          const values = deriveSa103sValues(estimate);
          return SA103S_BOX_MAP.map((entry) => (
            <BoxRow key={entry.key} entry={entry} boxValue={values[entry.key]} />
          ));
        })()}
      </ul>

      <p className="text-muted-foreground mt-5 text-center text-xs">
        These are estimates based on what you entered — not a filed tax return. You
        can also file free at{" "}
        <a
          href={HMRC_SA103S_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-dotted underline-offset-4"
        >
          gov.uk
        </a>
        .
      </p>

      <Button variant="link" onClick={onBack} className={linkClass}>
        Back
      </Button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* One box row                                                         */
/* ------------------------------------------------------------------ */

function BoxRow({
  entry,
  boxValue,
}: {
  entry: Sa103sBox;
  boxValue: Sa103sBoxValue;
}) {
  // The whole-pound figure (what Copy puts on the clipboard — HMRC's boxes want a bare
  // number, not a "£…" string), or null when the subbie must enter it from their own
  // records (e.g. box 20/21 when we only hold a trade-average estimate, never a filing
  // figure). Derivation lives in deriveSa103sValues — this row just renders.
  const rawValue = boxValue.value;

  return (
    <li className="border-border bg-card rounded-2xl border p-4">
      <div className="flex items-baseline justify-between gap-3">
        {/* Box number, or the "to be confirmed" state while the gate is closed. */}
        {HMRC_BOXES_SIGNED_OFF ? (
          <span className="text-sm font-bold">Box {entry.box}</span>
        ) : (
          <span className="text-muted-foreground text-xs font-semibold uppercase tracking-wide">
            Box number to be confirmed
          </span>
        )}
        {rawValue !== null && (
          <span className="text-lg font-bold tabular-nums">
            {formatGBP(rawValue)}
          </span>
        )}
      </div>

      <p className="mt-1.5 text-sm font-semibold">{entry.label}</p>
      <p className="text-muted-foreground mt-1 text-xs">{entry.hint}</p>

      {rawValue !== null ? (
        <CopyButton value={String(rawValue)} />
      ) : (
        <p className="text-muted-foreground mt-3 text-xs font-semibold">
          You&apos;ll enter this one yourself, from your own records.
        </p>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Copy button                                                         */
/* ------------------------------------------------------------------ */

// Copies just the bare numeric value (no "£", no commas) so it pastes straight into
// an HMRC form box. Shows a transient "Copied" confirmation.
function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be unavailable (permissions / insecure context); fail quietly
      // — the figure is still shown above for the subbie to type manually.
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      onClick={onCopy}
      className="mt-3 h-auto rounded-full px-4 py-1.5 text-xs font-semibold"
    >
      {copied ? "Copied ✓" : "Copy figure"}
    </Button>
  );
}
