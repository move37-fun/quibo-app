"use client";

/**
 * "Help me file my return" intro (client island) — the opt-in step reached from the
 * calculator's terminal DoneView. For now it is an INFORMATIONAL placeholder only: it
 * explains that Quibo can walk the subbie through their HMRC self-assessment box by box
 * and that they'll want their UTR, NI number and figures to hand — then tells them the
 * guided flow is coming and we'll be in touch. It deliberately collects NO personal data
 * yet (no UTR/NI/DOB/address/figures) — that is a separate follow-up (see the TODO below).
 *
 * Mirrors the success-panel layout used by DeclarationGate and StatementUploadForm
 * (tb-mark chip + heading + muted copy) so it stays in the existing design language.
 */

import { Button } from "@/components/ui/button";

// Muted, dotted-underline secondary link — same treatment as Calculator.tsx's shared
// `linkClass` (not exported there; the sub-step components each inline their own button
// classes, so we do the same rather than reaching across modules).
const linkClass =
  "mt-5 h-auto w-full p-0 text-sm font-semibold text-muted-foreground underline decoration-dotted underline-offset-4";

export function FileHelpIntro({
  onDone,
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
}) {
  // TODO(file-help): collect filing details here once (a) Aaron confirms the
  // software-not-agent line and (b) PII encryption/retention design is signed off —
  // see Things task.
  return (
    <div className="text-center">
      <span className="tb-mark mx-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl font-bold">
        🧾
      </span>
      <h2 className="mt-4 text-2xl font-bold">We&apos;ll help you file it</h2>
      <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
        Quibo can walk you through your HMRC self-assessment box by box, in plain
        English — no jargon, no guessing which figure goes where. When it&apos;s ready,
        have your UTR, National Insurance number and your figures to hand and we&apos;ll
        take it one step at a time.
      </p>
      <p className="text-muted-foreground mx-auto mt-3 max-w-sm text-sm font-semibold">
        This guided step is coming soon — we&apos;ll be in touch to walk you through it.
      </p>

      <Button variant="link" onClick={onDone} className={linkClass}>
        Back
      </Button>
    </div>
  );
}
