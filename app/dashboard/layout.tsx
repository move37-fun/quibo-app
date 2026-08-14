/**
 * Shell for the CUSTOMER dashboard (`/dashboard` and its subpaths).
 *
 * It exists for one reason: to mount a consent-withdrawal control on this
 * surface. `/dashboard` left `CONSENT.INTERNAL_ROUTE_PREFIXES` in Task 9, so a
 * real data subject here gets the banner like any other customer page — but
 * `CookieSettingsLink`'s only mount was `components/site/Footer.tsx`, which
 * neither dashboard page renders. Once the banner was dismissed there was no
 * way back to it without navigating out to the marketing site, and withdrawing
 * consent has to be as easy as giving it (PECR/UK GDPR). A whole site `Footer`
 * would be wrong here — it carries marketing navigation into a signed-in tax
 * surface — so this is the one control, and nothing else.
 *
 * Deliberately NOT an internal route: `CookieSettingsLink` does not read
 * `suppressed`, which is safe precisely because `/dashboard` is not suppressed.
 * If that ever changes, this button goes silently dead and the consumer needs
 * the check the consent rule currently says not to add speculatively.
 */

import { CookieSettingsLink } from "@/components/consent/CookieSettingsLink";

export default function CustomerDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // The pages size their own <main> with `flex-1`, so the footer sits at the
    // bottom of a short page rather than below the fold.
    <div className="flex min-h-svh flex-col">
      {children}
      <footer className="px-6 pb-6 text-center text-xs text-muted-foreground">
        <CookieSettingsLink className="underline underline-offset-4" />
      </footer>
    </div>
  );
}
