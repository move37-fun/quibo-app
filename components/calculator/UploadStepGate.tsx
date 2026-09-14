"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

/**
 * Which of the calculator's own upload steps is being guarded, in the `to`
 * vocabulary of app/upload/resume/route.ts: `page` is the CIS step, `bank` the
 * bank-statement step.
 */
export type UploadStepTarget = "page" | "bank";

/**
 * Keeps the calculator's own upload steps from becoming a second journey.
 *
 * ⛔ THE DEFECT THIS CLOSES. Since 10 Sep 2026 capture redirects every web
 * subbie to /upload/<token>, which retired the calculator's session door for
 * the web path, but the door was left reachable: `clampStep` still honours
 * ?step=cis and ?step=upload whenever the tab's sessionStorage holds
 * `captured` and a `leadId`. A hand-typed or bookmarked URL therefore opened a
 * parallel upload journey against the same lead, writing through the session
 * door while the subbie's token page showed nothing had arrived.
 *
 * ⚠️ THE DOOR IS NOT CLOSED, ONLY DEFERRED, and that is deliberate.
 * `provisionCapturedLead` is best effort and never throws, so a capture can
 * return a lead id and no token (a GoTrue outage, a mint failure). Those
 * subbies have no tokenised journey to be sent to, and the session door is the
 * only upload route they have. Closing it outright would strand them, so every
 * outcome that is not a confirmed live token renders `children`.
 *
 * NO RESTORE DETECTION, DELIBERATELY. The gate does not distinguish a restore
 * from an in-flow transition, because no case is better served by the narrower
 * rule: `onCaptured` only falls through to `setStep("cis")` when NO token was
 * minted, so an in-flow `cis` already implies no token and the gate is a no-op
 * there; and the one in-flow route to `upload` (the `file_help` "Send us your
 * statements" CTA) is a subbie who, if they hold a token, also belongs in their
 * tokenised journey rather than beside it.
 *
 * A REAL FORM POST, not a fetch and not a router navigation. /upload/resume
 * answers 303 with the token in the `Location` header, so only a browser
 * document navigation can follow it without the credential entering
 * JavaScript, and a document navigation also discards any resident
 * fbevents.js before it reaches a URL that IS the credential. Same shape as
 * components/calculator/steps/DoneStep.tsx.
 *
 * The probe is /api/upload/resume-target, which exists for exactly this
 * question, answers a boolean and nothing else, and is already the probe
 * DoneStep uses. The token never enters this component, sessionStorage or any
 * URL: this file handles a boolean.
 */
export function UploadStepGate({
  leadId,
  to,
  children,
}: {
  /** The lead whose tokenised journey we are asking about. Never a token. */
  leadId: string;
  /** Where in that journey this step's equivalent lives. */
  to: UploadStepTarget;
  /** The session door: the calculator's own upload forms. */
  children: ReactNode;
}) {
  // `null` while the probe is in flight: render NEITHER branch rather than
  // flashing an upload form at someone about to be navigated away from it.
  const [hasToken, setHasToken] = useState<boolean | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    // Back to "asking" for a NEW lead, so the answer can never be the previous
    // lead's. Unreachable from the calculator today — the outer guard remounts
    // this component on `null → string` — but without it a changed `leadId`
    // would leave `hasToken` true, and the `[hasToken]` effect would not re-fire
    // on an unchanged value: the new lead would get a hidden form that is
    // rendered and never submitted, with no session door behind it. That is a
    // strand, not a flash.
    setHasToken(null);
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/upload/resume-target", {
          method: "POST",
          headers: { "content-type": "application/json" },
          // In the BODY, never a query string: a URL is read by the Meta Pixel
          // on load. Pinned by "puts the lead id in the POST body, never in the
          // URL" in this component's test.
          body: JSON.stringify({ leadId }),
        });
        const body = (await response.json()) as { hasToken?: boolean };
        if (!cancelled) setHasToken(body?.hasToken === true);
      } catch {
        // Degrade to the session door, never to nothing at all: it is the only
        // surface that can still accept a file.
        if (!cancelled) setHasToken(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [leadId]);

  // Submitted imperatively rather than by asking the subbie to press anything:
  // they did not choose this screen, and the journey they already have is where
  // they belong. `.submit()` also bypasses React's synthetic submit handling,
  // which is what makes it a plain document navigation.
  useEffect(() => {
    if (hasToken === true) formRef.current?.submit();
  }, [hasToken]);

  if (hasToken === null) return null;

  if (hasToken) {
    return (
      <form ref={formRef} action="/upload/resume" method="post" hidden>
        <input type="hidden" name="leadId" value={leadId} />
        <input type="hidden" name="to" value={to} />
      </form>
    );
  }

  return <>{children}</>;
}
