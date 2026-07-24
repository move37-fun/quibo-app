"use client";

/**
 * "Help me file my return" intro (client island) — the opt-in step reached from the
 * calculator's terminal DoneView. It offers two things:
 *
 *  1. The box-by-box SA103S assist (`onShowBoxGuide`) — the no-PII subset we can ship
 *     now: it just tells the subbie which figure from their estimate goes in which
 *     HMRC box so they file the real form themselves. No personal data, no submission.
 *  2. The FULLY guided flow (with UTR / NI etc.) is still coming — that collects PII
 *     and stays gated on Aaron's software-not-agent sign-off + the PII encryption/
 *     retention design (see the TODO below). This shell deliberately collects NO
 *     personal data (no UTR/NI/DOB/address/figures).
 *
 * Mirrors the success-panel layout used by DeclarationGate and StatementUploadForm
 * (tb-mark chip + heading + muted copy) so it stays in the existing design language.
 */

import { Button } from "@/components/ui/button";

// Shared CTA styling — the chunky, full-width pill the brand uses for primary actions
// (matches Calculator.tsx's `ctaClass`; inlined here as the sub-step components each
// own their button classes rather than reaching across modules).
const ctaClass = "mt-5 h-auto w-full rounded-full py-3.5 text-base font-bold";
// Muted, dotted-underline secondary link — same treatment as Calculator.tsx's shared
// `linkClass`.
const linkClass =
  "mt-3 h-auto w-full p-0 text-sm font-semibold text-muted-foreground underline decoration-dotted underline-offset-4";

export function FileHelpIntro({
  onDone,
  onShowBoxGuide,
  onPrepareReturn,
}: {
  /**
   * The lead this filing step belongs to, and the anonymous browser session. Both are
   * threaded in ready for the future collection step to bind to; the informational shell
   * doesn't read them yet, so they're intentionally left out of the destructure to avoid
   * an unused-variable lint error.
   */
  leadId: string;
  sessionId: string;
  /** Return to the DoneView. */
  onDone: () => void;
  /**
   * Advance to the box-by-box SA103S assist. Optional — the CTA renders only when
   * provided, so this intro degrades to its informational form if the guide isn't wired.
   */
  onShowBoxGuide?: () => void;
  /**
   * Advance to the "prepare my return to print & post" step (collects SA100 PII, renders a
   * print-ready return). Optional — the parent only passes it when PAPER_POST_FLOW_ENABLED is
   * on AND we hold real (non-defaulted) expenses, so the CTA is dark otherwise.
   */
  onPrepareReturn?: () => void;
}) {
  // TODO(file-help): collect filing details (UTR/NI/…) here once (a) Aaron confirms the
  // software-not-agent line and (b) PII encryption/retention design is signed off —
  // see Things task. The box guide below is the no-PII subset that sits SAFELY on this
  // side of that gate, so it can ship before the guided/PII flow is built.
  return (
    <div className="text-center">
      <span className="tb-mark mx-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl font-bold">
        🧾
      </span>
      <h2 className="mt-4 text-2xl font-bold">We&apos;ll help you file it</h2>
      <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
        Filing it yourself? We can show you exactly which figure from your
        estimate goes in which box on the HMRC self-employment form — in plain
        English, no guessing. You copy each one across and file it yourself.
      </p>

      {onShowBoxGuide && (
        <Button onClick={onShowBoxGuide} className={ctaClass}>
          Show me which boxes to fill →
        </Button>
      )}

      {/* Prepare-and-post: the fuller offering (collects your details, hands you a print-ready
          return). Gated behind PAPER_POST_FLOW_ENABLED by the parent, so it's dark by default. */}
      {onPrepareReturn && (
        <Button
          onClick={onPrepareReturn}
          variant="outline"
          className="mt-3 h-auto w-full rounded-full py-3.5 text-base font-bold"
        >
          Prepare my return to print & post →
        </Button>
      )}

      <p className="text-muted-foreground mx-auto mt-4 max-w-sm text-xs">
        Prefer us to walk you through the whole thing step by step? That fully
        guided service is coming soon — we&apos;ll be in touch.
      </p>

      <Button variant="link" onClick={onDone} className={linkClass}>
        Back
      </Button>
    </div>
  );
}
