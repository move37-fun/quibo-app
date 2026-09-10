"use client";

/**
 * "Help me file my return" intro (client island) — the opt-in step reached from the
 * calculator's terminal DoneView. It offers two things:
 *
 *  1. The box-by-box SA103S assist (`onShowBoxGuide`) — the no-PII subset we can ship
 *     now: it just tells the subbie which figure from their estimate goes in which
 *     HMRC box so they file the real form themselves. No personal data, no submission.
 *  2. The route into the DOCUMENT journey (`onSendStatements`) — the bank-statement
 *     step, so the return is prepared from figures we parsed and the customer
 *     confirmed, then authorised and charged for on the dashboard.
 *
 *  ⛔ It used to offer a third thing, and that is the one to understand before
 *  changing this file: the PII-collecting "prepare my return" step
 *  (`onPrepareReturn`), live since Aaron's 24 Jul 2026 software-not-agent sign-off.
 *  It prepared a real SA100 + SA103S from figures the subbie TYPED — no documents,
 *  no second check, and no charge for the deliverable priced at £49/£99. Closed on
 *  10 Sep 2026: `SELF_REPORTED_FILING_OPEN` is false, so the parent passes
 *  `onSendStatements` instead. Full reasoning, and the product question still open,
 *  in config/self-reported-filing.ts and finding 13 of the intake test plan.
 *
 *  This shell itself deliberately collects NO personal data (no UTR/NI/DOB/address/
 *  figures) — it only renders the CTAs that lead onward.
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
  onSendStatements,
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
   *
   * ⛔ Dark for everyone today: `SELF_REPORTED_FILING_OPEN` is false, so the parent
   * passes `onSendStatements` instead. See config/self-reported-filing.ts.
   */
  onPrepareReturn?: () => void;
  /**
   * Send the subbie into the DOCUMENT journey — the bank-statement step — instead of
   * preparing a return from figures they typed. This is what replaced the
   * "prepare my return" CTA when the self-reported branch closed: the offer is still
   * "we'll get your return ready", but the figures have to come from evidence we
   * parsed. Optional and mutually exclusive with `onPrepareReturn` in practice; the
   * parent passes exactly one.
   */
  onSendStatements?: () => void;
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
        if you&apos;d rather we got it ready for you, send us your statements
        and we&apos;ll work your figures out from them — you choose how you file
        it from there.
      </p>

      {onShowBoxGuide && (
        <Button onClick={onShowBoxGuide} className="w-full mt-5">
          Show me which boxes to fill →
        </Button>
      )}

      {/* Prepare-and-file: the fuller offering (collects your details, then lets them choose
          how to file). Gated behind PAPER_POST_FLOW_ENABLED by the parent, so it's dark by
          default — and dark for EVERYONE while SELF_REPORTED_FILING_OPEN is false. */}
      {onPrepareReturn && (
        <Button
          onClick={onPrepareReturn}
          variant="outline"
          className="w-full mt-3"
        >
          Prepare my return →
        </Button>
      )}

      {/* What replaced it: the same promise ("we'll get it ready") pointed at the document
          journey, so the figures come from statements we parse rather than from numbers the
          subbie typed into an estimate. The label says what we need FROM them, not what the
          system does, because that is the part they have to act on. */}
      {onSendStatements && (
        <Button
          onClick={onSendStatements}
          variant="outline"
          className="w-full mt-3"
        >
          Send us your statements →
        </Button>
      )}

      <p className="text-muted-foreground mx-auto mt-4 max-w-sm text-xs">
        Prefer us to walk you through the whole thing step by step? That fully
        guided service is coming soon — we&apos;ll be in touch.
      </p>

      <Button variant="subtle-link" onClick={onDone} className="w-full mt-3">
        Back
      </Button>
    </div>
  );
}
