"use client";

/**
 * "Help me file my return" intro (client island) — the opt-in step reached from the
 * calculator's terminal DoneView. It offers two things:
 *
 *  1. The box-by-box SA103S assist (`onShowBoxGuide`) — the no-PII subset we can ship
 *     now: it just tells the subbie which figure from their estimate goes in which
 *     HMRC box so they file the real form themselves. No personal data, no submission.
 *  2. The PII-collecting "prepare my return" step (`onPrepareReturn`) — live since Aaron's
 *     24 Jul 2026 software-not-agent sign-off, behind PAPER_POST_FLOW_ENABLED (on in
 *     staging AND production). It collects the SA100 details (UTR/NI/DOB/address) in
 *     PrepareReturnForm, then lets the subbie choose how to file: post the printed
 *     SA100 + SA103S, or type the figures into their own HMRC account online. This
 *     shell itself deliberately collects NO personal data (no UTR/NI/DOB/address/
 *     figures) — it only renders the CTA that leads there.
 *
 * Mirrors the success-panel layout used by DeclarationGate and StatementUploadForm
 * (tb-mark chip + heading + muted copy) so it stays in the existing design language.
 */

import { ReceiptText } from "lucide-react";
import { Button } from "@/components/ui/button";

export function FileHelpIntro({
  onDone,
  onShowBoxGuide,
  onPrepareReturn,
}: {
  /**
   * The lead this filing step belongs to, threaded in ready for the future
   * collection step to bind to; the informational shell doesn't read it yet, so
   * it's intentionally left out of the destructure to avoid an unused-variable
   * lint error.
   *
   * A `sessionId` used to be threaded alongside it and was never read either.
   * It is gone because its source is: the calculator no longer holds a
   * mount-time session id to pass down. If the collection step needs the
   * functional binding, it should call `getOrCreateFunctionalSessionId()` at
   * the point of use rather than have one threaded through screens that don't
   * use it.
   */
  leadId: string;
  /** Return to the DoneView. */
  onDone: () => void;
  /**
   * Advance to the box-by-box SA103S assist. Optional — the CTA renders only when
   * provided, so this intro degrades to its informational form if the guide isn't wired.
   */
  onShowBoxGuide?: () => void;
  /**
   * Advance to the "prepare my return" step (collects SA100 PII, then lets the subbie choose
   * how to file — post the printed forms, or type the figures into HMRC online — on the
   * screen that follows). Optional — the parent only passes it when PAPER_POST_FLOW_ENABLED
   * is on AND we hold real (non-defaulted) expenses, so the CTA is dark otherwise.
   */
  onPrepareReturn?: () => void;
}) {
  return (
    <div className="text-center">
      {/* Decorative brandmark, so the icon is aria-hidden: the heading below already
          names the screen, and the emoji this replaced was announced as "receipt". */}
      <span className="tb-mark mx-auto flex h-14 w-14 items-center justify-center rounded-full">
        <ReceiptText aria-hidden className="size-7" />
      </span>
      <h2 className="mt-4 text-2xl font-bold">We&apos;ll help you file it</h2>
      <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
        Filing it yourself? We can show you exactly which figure from your
        estimate goes in which box on the HMRC self-employment form — in plain
        English, no guessing. You copy each one across and file it yourself. Or,
        if you&apos;d rather we got it ready for you, give us your details and
        we&apos;ll prepare the return — you choose how you file it from there.
      </p>

      {onShowBoxGuide && (
        <Button onClick={onShowBoxGuide} size="lg" className="w-full mt-5">
          Show me which boxes to fill →
        </Button>
      )}

      {/* Prepare-and-file: the fuller offering (collects your details, then lets them choose
          how to file). Gated behind PAPER_POST_FLOW_ENABLED by the parent, so it's dark by
          default. */}
      {onPrepareReturn && (
        <Button
          onClick={onPrepareReturn}
          variant="outline"
          size="lg"
          className="w-full mt-3"
        >
          Prepare my return →
        </Button>
      )}

      <p className="text-muted-foreground mx-auto mt-4 max-w-sm text-xs">
        Prefer us to walk you through the whole thing step by step? That fully
        guided service is coming soon — we&apos;ll be in touch.
      </p>

      <Button
        variant="subtle-link"
        size="block"
        onClick={onDone}
        className="mt-3"
      >
        Back
      </Button>
    </div>
  );
}
