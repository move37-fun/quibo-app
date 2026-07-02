"use client";

/**
 * Persistent "Cookie settings" trigger for the site footer. Re-opens the
 * consent banner so a visitor can change their choice at any time (a PECR
 * requirement). Styled to sit inline with the footer's other legal links.
 */

import { CONSENT } from "@/config/consent";
import { useConsent } from "@/lib/consent/context";

export function CookieSettingsLink({ className }: { className?: string }) {
  const { openSettings } = useConsent();
  return (
    <button type="button" onClick={openSettings} className={className}>
      {CONSENT.COPY.REOPEN_TRIGGER}
    </button>
  );
}
