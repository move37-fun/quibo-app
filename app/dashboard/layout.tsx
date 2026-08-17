/**
 * Shell for the CUSTOMER dashboard (`/dashboard` and its subpaths).
 *
 * It mounts the two controls that have to be reachable from EVERY dashboard
 * state, because neither belongs to any one page:
 *
 * 1. CONSENT WITHDRAWAL. `/dashboard` left `CONSENT.INTERNAL_ROUTE_PREFIXES`
 *    in Task 9, so a real data subject here gets the banner like any other
 *    customer page — but `CookieSettingsLink`'s only mount was
 *    `components/site/Footer.tsx`, which neither dashboard page renders. Once
 *    the banner was dismissed there was no way back to it without navigating
 *    out to the marketing site, and withdrawing consent has to be as easy as
 *    giving it (PECR/UK GDPR).
 *
 * 2. SIGN OUT. The same shape of gap, and this one stranded people rather
 *    than merely inconveniencing them. The customer surface had no sign-out
 *    affordance at all — the app's only one lives in the admin sidebar — and
 *    the case it trapped was a signed-in customer with no matching case:
 *    `page.tsx` renders "We haven't found a case for you yet", whose single
 *    link goes to `/#trades`, and the marketing navbar's only auth link is
 *    "Sign in" → `/login`, which redirects an already-authenticated visitor
 *    straight back to `/dashboard`. A closed loop with no way out — which
 *    matters most on a shared or borrowed device.
 *
 *    It belongs HERE and not on that card. A customer WITH a case had no exit
 *    either, so fixing the empty state alone would have treated the symptom
 *    and left the same gap on the other three states this shell wraps
 *    (adoption interstitial, case overview, the load-failure card).
 *
 * A whole site `Footer` would be wrong here — it carries marketing navigation
 * into a signed-in tax surface — so these two controls are all this holds.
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
      <footer className="flex items-center justify-center gap-3 px-6 pb-6 text-center text-xs text-muted-foreground">
        <CookieSettingsLink className="underline underline-offset-4" />
        <span aria-hidden="true">·</span>
        {/*
         * A plain POST form, so signing out needs no client JS and no new
         * endpoint: `/auth/signout` is the same route the admin shell posts
         * to, and it is POST-only precisely so a prefetch or a crawler cannot
         * end someone's session. It clears the Supabase cookies server-side
         * and 303s to /login.
         *
         * Wording pairs with the marketing navbar's "Sign in"; the admin shell
         * says "Log out" in its own staff vocabulary, and the two surfaces are
         * read by different audiences.
         */}
        <form action="/auth/signout" method="post">
          <button type="submit" className="underline underline-offset-4">
            Sign out
          </button>
        </form>
      </footer>
    </div>
  );
}
