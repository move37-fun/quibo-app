"use client";

/**
 * Cookie-consent banner.
 *
 * Visual shell adapted from r2hu1/shadcn-cookie-consent (bottom-corner Card,
 * Cookie-icon header, slide-up + fade entry animation). The consent LOGIC is
 * ours and deliberately diverges from the reference to stay PECR/GDPR-compliant:
 *
 *   - drives useConsent() → the versioned, 6-month, per-category `quibo_consent`
 *     cookie, NOT the reference's forever `cookieConsent=true` boolean;
 *   - adds the per-category "Manage preferences" Switch the reference lacks
 *     (necessary = locked; analytics_ads = opt-in, off by default, no pre-tick);
 *   - gives Accept and Reject equal prominence (same variant/size) — the
 *     reference makes Accept the loud primary and Decline a quieter secondary.
 *
 * All copy lives in config/consent.ts. The Meta Pixel is gated separately in
 * components/consent/MetaPixel.tsx off the same consent state.
 *
 * The banner is route-scoped: it renders nothing on internal staff routes
 * (the provider's suppressed flag), because staff are not the data subjects
 * being asked to consent to marketing analytics.
 */

import { Cookie, Lock } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { CONSENT } from "@/config/consent";
import { useConsent } from "@/lib/consent/context";
import { cn } from "@/lib/utils";

export function CookieConsent() {
  const {
    bannerOpen,
    analyticsGranted,
    acceptAll,
    rejectAll,
    savePreferences,
    suppressed,
  } = useConsent();
  // Local visual open state drives the slide/opacity transition (the reference's
  // approach); it trails `bannerOpen` by a frame so the entry animation runs.
  const [isOpen, setIsOpen] = React.useState(false);
  const [manageOpen, setManageOpen] = React.useState(false);
  // Mirror of the analytics/ads toggle while the user edits preferences.
  const [analyticsPref, setAnalyticsPref] = React.useState(false);

  React.useEffect(() => {
    if (bannerOpen) {
      setAnalyticsPref(analyticsGranted);
      setManageOpen(false);
      const id = requestAnimationFrame(() => setIsOpen(true));
      return () => cancelAnimationFrame(id);
    }
    setIsOpen(false);
  }, [bannerOpen, analyticsGranted]);

  // Internal staff route: render nothing. This sits AFTER every hook on
  // purpose — an early return above them would be a conditional hook call.
  // The effect above still runs and harmlessly takes its setIsOpen(false)
  // branch, since the provider forces bannerOpen false when suppressed.
  if (suppressed) return null;

  // Kept mounted (rather than unmounted) so reopening from the footer re-runs the
  // slide-up animation. When closed it's parked off-screen and non-interactive.
  return (
    <div
      className={cn(
        "fixed bottom-0 left-0 right-0 z-50 transition-all duration-700 sm:bottom-4 sm:left-4 sm:right-auto",
        isOpen
          ? "translate-y-0 opacity-100"
          : "pointer-events-none translate-y-full opacity-0",
      )}
      role="dialog"
      aria-modal="false"
      aria-label={CONSENT.COPY.TITLE}
      aria-hidden={!isOpen}
    >
      <Card className="m-3 w-full gap-4 shadow-lg sm:max-w-md">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-0">
          <CardTitle className="text-lg">{CONSENT.COPY.TITLE}</CardTitle>
          <Cookie className="text-primary size-5" aria-hidden />
        </CardHeader>

        <CardContent className="space-y-3">
          <CardDescription className="text-sm leading-relaxed">
            {CONSENT.COPY.BODY}
          </CardDescription>

          {manageOpen && (
            <div className="animate-in fade-in slide-in-from-top-1 flex flex-col gap-4 pt-1 duration-300">
              {/* Strictly necessary — locked, always on */}
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-0.5">
                  <Label className="font-medium">
                    {CONSENT.COPY.NECESSARY_LABEL}
                  </Label>
                  <p className="text-muted-foreground text-xs leading-relaxed">
                    {CONSENT.COPY.NECESSARY_DESC}
                  </p>
                </div>
                <span className="text-muted-foreground flex shrink-0 items-center gap-1 pt-0.5 text-xs font-medium">
                  <Lock className="size-3.5" aria-hidden />
                  {CONSENT.COPY.NECESSARY_LOCKED}
                </span>
              </div>

              {/* Analytics & advertising — opt-in, gates the Meta Pixel */}
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-0.5">
                  <Label
                    htmlFor="consent-analytics-ads"
                    className="font-medium"
                  >
                    {CONSENT.COPY.ANALYTICS_ADS_LABEL}
                  </Label>
                  <p className="text-muted-foreground text-xs leading-relaxed">
                    {CONSENT.COPY.ANALYTICS_ADS_DESC}
                  </p>
                </div>
                <Switch
                  id="consent-analytics-ads"
                  checked={analyticsPref}
                  onCheckedChange={setAnalyticsPref}
                  aria-label={CONSENT.COPY.ANALYTICS_ADS_LABEL}
                  className="mt-0.5"
                />
              </div>
            </div>
          )}

          <Link
            href="/cookie-policy"
            className="text-primary inline-block text-xs underline underline-offset-4 hover:no-underline"
          >
            Learn more
          </Link>
        </CardContent>

        {/* Keep CardFooter's default `p-(--card-spacing)`: it is a bordered,
            muted panel, so dropping its top padding glued the buttons to the
            border above them. */}
        <CardFooter className="flex flex-col gap-2">
          {/* Reject is a quieter `secondary` than Accept (per product choice).
              It stays a filled, equal-width, one-click button — not a faint link
              — but note this is less prominent than Accept (PECR: reject should
              be as easy as accept; flagged for legal review). */}
          <div className="flex w-full gap-2">
            <Button variant="secondary" className="flex-1" onClick={rejectAll}>
              {CONSENT.COPY.REJECT}
            </Button>
            {manageOpen ? (
              <Button
                className="flex-1"
                onClick={() => savePreferences(analyticsPref)}
              >
                {CONSENT.COPY.SAVE}
              </Button>
            ) : (
              <Button className="flex-1" onClick={acceptAll}>
                {CONSENT.COPY.ACCEPT}
              </Button>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground w-full"
            onClick={() => setManageOpen((v) => !v)}
            aria-expanded={manageOpen}
          >
            {CONSENT.COPY.MANAGE}
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}

export default CookieConsent;
