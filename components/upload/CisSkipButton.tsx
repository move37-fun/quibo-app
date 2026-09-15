"use client";

/**
 * "I have no CIS statements" — the control that records a skip and moves on.
 *
 * ⛔ WHY THIS IS ITS OWN CLIENT COMPONENT, NOT `CisStatementUploadForm`'s
 * `onSkip` PROP. That form is rendered from a Server Component
 * (app/upload/[token]/page.tsx), and passing ANY function across the RSC
 * boundary — even a no-op arrow — throws at render as the masked React error
 * #441 ("Event handlers cannot be passed to Client Component props"). It
 * type-checks and the jsdom suite renders the form directly rather than across
 * that boundary, so neither tsc nor `npm test` can see the 500 it caused last
 * time this was tried; the token page's own comment records that history.
 * Mounting this component beside the form, rather than threading a callback
 * into it, keeps the boundary intact: `onSkip` stays unused from any Server
 * Component.
 *
 * ⚠️ NAVIGATES EVEN WHEN THE POST FAILS. The skip is a convenience, not a
 * consent record: a subbie whose phone dropped the request must not be trapped
 * on a step they have told us does not apply to them.
 *
 * Before FIX 1 (lib/journey/step-guard.ts, 15 Sep 2026) a failed POST left
 * the recorded position at `cis_documents`, so navigating to `/bank` bounced
 * straight back here — the skip button's one failure mode was silently
 * returning the subbie to the exact page they had just tried to leave.
 * `bank_documents` is now ALWAYS servable regardless of position, so the
 * navigation genuinely lands on `/bank` and stays there even when the POST
 * failed. The real cost of a failed POST is narrower: `cis_skipped_at` was
 * never recorded, so the subbie is simply asked once more on their next
 * visit to the CIS step.
 *
 * A document navigation rather than a router push: /upload paths are
 * credentials and only a document navigation drops a resident fbevents.js.
 */

import { Button } from "@/components/ui/button";

export function CisSkipButton({
  token,
  nextHref,
}: {
  token: string;
  nextHref: string;
}) {
  async function handleSkip() {
    try {
      await fetch("/api/upload/cis-skip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
    } catch {
      // Swallowed on purpose — see the file header. A network blip must not
      // trap the subbie on this step; they are simply asked again next visit.
    }
    window.location.assign(nextHref);
  }

  return (
    <Button
      type="button"
      variant="ghost"
      className="w-full"
      onClick={() => void handleSkip()}
    >
      I have no CIS statements
    </Button>
  );
}
