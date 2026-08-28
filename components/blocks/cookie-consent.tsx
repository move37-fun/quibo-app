"use client";

/**
 * Cookie-consent banner — the `mini` variant.
 *
 * Visual shell adapted from r2hu1/shadcn-cookie-consent, specifically its
 * `mini` variant (slim full-width bar, `sm:max-w-3xl`, no header/title/icon,
 * description and actions on one row). It replaced that reference's `default`
 * bottom-corner Card on 2026-08-28, because the Card covered ~52% of a 390x812
 * viewport and so sat on top of the calculator ad traffic lands on. The
 * evidence: of 1,220 ad-sourced sessions over 24-27 Aug 2026, only 2.4%
 * answered the banner at all, while 55% of those who DID answer granted
 * consent — an occlusion problem, not a rejection problem.
 *
 * The consent LOGIC is ours and deliberately diverges from the reference to
 * stay PECR/GDPR-compliant:
 *
 *   - drives useConsent() → the versioned, 6-month, per-category `quibo_consent`
 *     cookie, NOT the reference's forever `cookieConsent=true` boolean;
 *   - adds the per-category preferences the reference lacks (necessary = locked;
 *     analytics_ads = opt-in, off by default, no pre-tick). A slim bar cannot
 *     hold two Switch rows without growing back into a card, so these moved out
 *     of an inline expansion and into a Dialog;
 *   - gives Reject and Accept EQUAL prominence — identical variant AND size.
 *     The reference makes Accept the loud primary and Decline a quieter
 *     secondary, and so did we until 2026-08-28; this closes the "flagged for
 *     legal review" note that sat on those buttons, since PECR wants refusing
 *     to be as easy as accepting. It costs a little accept rate on purpose:
 *     biasing the banner toward Accept to repair a tracking number is exactly
 *     the nudging the ICO warns against. Do not restore the asymmetry.
 *
 * All copy lives in config/consent.ts — the bar shows COPY.BODY_SHORT and the
 * dialog carries the full COPY.BODY, so the complete disclosure is one click
 * away rather than dropped. The Meta Pixel is gated separately in
 * components/consent/MetaPixel.tsx off the same consent state.
 *
 * The banner is route-scoped: it renders nothing on internal staff routes
 * (the provider's suppressed flag), because staff are not the data subjects
 * being asked to consent to marketing analytics.
 */

import { Lock } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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

  // Re-seed the toggle from the live consent state every time the dialog opens,
  // so an abandoned edit never carries a stale value into the next one.
  const openManage = () => {
    setAnalyticsPref(analyticsGranted);
    setManageOpen(true);
  };

  return (
    <>
      {/* Kept mounted (rather than unmounted) so reopening from the footer re-runs
          the slide-up animation. When closed it's parked off-screen and
          non-interactive. Geometry is the reference's `mini` variant — a slim bar
          rather than a corner card, so it no longer covers the calculator. */}
      <div
        className={cn(
          "fixed bottom-4 left-0 right-0 z-50 w-full transition-all duration-700 sm:left-4 sm:max-w-3xl",
          isOpen
            ? "translate-y-0 opacity-100"
            : "pointer-events-none translate-y-full opacity-0",
        )}
        role="dialog"
        aria-modal="false"
        aria-label={CONSENT.COPY.TITLE}
        aria-hidden={!isOpen}
      >
        <Card className="mx-3 gap-0 p-0 py-3 shadow-lg">
          <CardContent className="grid gap-3 p-0 px-3.5 sm:flex sm:items-center sm:gap-4">
            <div className="flex-1 space-y-1">
              <CardDescription className="text-xs sm:text-sm">
                {CONSENT.COPY.BODY_SHORT}
              </CardDescription>
              <div className="flex items-center gap-3">
                {/* `subtle-link` paints nothing, which is what makes the zero
                    horizontal padding safe here — see the Button size trap in
                    .claude/rules/design-system.md. */}
                <Button
                  variant="subtle-link"
                  size="sm"
                  className="px-0 text-xs"
                  onClick={openManage}
                  aria-haspopup="dialog"
                >
                  {CONSENT.COPY.MANAGE}
                </Button>
                <Link
                  href="/cookie-policy"
                  className="text-primary text-xs underline underline-offset-4 hover:no-underline"
                >
                  Learn more
                </Link>
              </div>
            </div>

            {/* Reject and Accept are deliberately IDENTICAL in variant and size.
                See the file docstring: do not make Accept the primary again. */}
            <div className="flex items-center justify-end gap-2 sm:gap-3">
              <Button
                size="sm"
                className="flex-1 sm:flex-none"
                onClick={rejectAll}
              >
                {CONSENT.COPY.REJECT}
              </Button>
              <Button
                size="sm"
                className="flex-1 sm:flex-none"
                onClick={acceptAll}
              >
                {CONSENT.COPY.ACCEPT}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Per-category preferences. In a dialog because the slim bar has no room
          for two Switch rows, and it carries the full COPY.BODY so the whole
          disclosure stays one click from the bar. */}
      <Dialog open={manageOpen} onOpenChange={setManageOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{CONSENT.COPY.MANAGE}</DialogTitle>
            <DialogDescription className="text-left leading-relaxed">
              {CONSENT.COPY.BODY}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4">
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
                <Label htmlFor="consent-analytics-ads" className="font-medium">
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

          <DialogFooter>
            <Button
              onClick={() => {
                savePreferences(analyticsPref);
                setManageOpen(false);
              }}
            >
              {CONSENT.COPY.SAVE}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default CookieConsent;
