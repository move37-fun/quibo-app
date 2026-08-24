"use client";

/**
 * The navbar's account affordance: "Sign in" for a visitor, "My account" for
 * someone who already has a session.
 *
 * WHY THE LABEL IS DECIDED IN THE BROWSER. `Navbar` is shared chrome on the ISR
 * trade and town pages (`revalidate = 300`), and reading the session cookie
 * server-side to choose this one word would opt every one of those pages out of
 * its cache. That is the cost the Navbar's own comment refused, and it was
 * right to. `getSession()` reads `document.cookie` and makes NO network call,
 * so the page stays cacheable and the wording is corrected on hydration.
 *
 * THE PRICE, stated plainly: a signed-in visitor sees "Sign in" for one paint
 * before it becomes "My account". That flicker buys a cached pSEO surface, and
 * it is a deliberate trade rather than an oversight — do not "fix" it by moving
 * the check to the server.
 *
 * THE SIGNED-IN HREF DOES NOT CHANGE. `/login` already redirects an
 * authenticated visitor to their own home via `signedInHomePath`, so the
 * destination is correct and only the wording ever lied. Pointing "My account"
 * straight at `/dashboard` instead would mean deciding the role in the browser,
 * and role is read through the service-role client and never from a client
 * claim — an admin would be sent to the customer dashboard.
 *
 * BUT THE SIGNED-IN BRANCH IS A PLAIN `<a>`, NOT A `<Link>`, AND THAT IS LOAD-
 * BEARING PRIVACY CODE — do not "tidy" it back to `<Link>` for consistency with
 * the branch beside it. `/login` is in `CONSENT.INTERNAL_ROUTE_PREFIXES`, so the
 * consent provider suppresses the Meta Pixel there — but suppression only stops
 * OUR `PageView`; it cannot unload `fbevents.js`, which has no uninstall API. On
 * a soft navigation the script stays resident in the same document, and Meta's
 * own automatic collection (button-click subscription, automatic advanced
 * matching, both configured server-side in Events Manager) can keep transmitting
 * the current URL with no call from our code.
 *
 * A document navigation is what actually removes it: the browser tears down the
 * page, so `/login` — and whatever `signedInHomePath` redirects on to — starts
 * with no pixel at all. That matters most for an ADMIN, because the redirect
 * lands on `/admin` and residency would then persist across every subsequent
 * in-admin soft navigation, including `/admin/leads/<uuid>`: the exact
 * disclosure the consent route gate was built to stop. The cost is one full page
 * load on a click that was always leaving the marketing site anyway.
 * See .claude/rules/consent.md and test/no-soft-nav-into-internal-routes.test.ts.
 *
 * THE SIGNED-OUT HREF IS `/signup`, and this used to be `/login` for both. That
 * made the navbar — the only account affordance on every marketing and trade
 * page — hand every new subbie the one door that cannot create an account:
 * LoginForm pins `shouldCreateUser: false`, so GoTrue answered a first-time
 * address with `422 otp_disabled` and the form blamed the address. /signup is
 * strictly the more capable door for a visitor with no session, which is why
 * "Sign in" is still honest wording for it: `shouldCreateUser: true` provisions
 * a first-time address, and for an address that already exists GoTrue simply
 * emails the sign-in link, exactly as /login would. A returning customer is
 * therefore never stranded, and finds "Already have an account? Sign in" there
 * regardless.
 *
 * BOTH DESTINATIONS REDIRECT AN AUTHENTICATED VISITOR, so the pre-hydration
 * paint is safe: /signup bounces a signed-in visitor through `signedInHomePath`
 * just as /login does. Whoever clicks before the cookie is read lands correctly
 * either way — the browser is still not deciding the role.
 *
 * The anon key reaches this component as a prop and therefore sits in the
 * cached HTML of every marketing page. That is fine and already true of
 * `/login`: it is the non-secret, RLS-scoped publishable key.
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { createAuthBrowserClient } from "@/lib/supabase/auth-browser";

export function AccountNavLink({
  url,
  anonKey,
}: {
  url: string;
  anonKey: string;
}) {
  // Starts false so the first client render matches the server's markup —
  // deciding this during the initial render would be a hydration mismatch.
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let active = true;

    createAuthBrowserClient(url, anonKey)
      .auth.getSession()
      .then(({ data }) => {
        if (active) setSignedIn(data.session !== null);
      })
      .catch(() => {
        // A missing or malformed cookie is not worth surfacing in the navbar.
        // Staying signed-out is safe: /signup emails a link to an existing
        // account just as readily as it creates a new one, so an expired
        // session still gets its owner back in.
      });

    return () => {
      active = false;
    };
  }, [url, anonKey]);

  // `/signup` is a public route, so it keeps `<Link>`'s soft navigation and
  // prefetch. `/login` is consent-suppressed, so it takes a document navigation
  // instead — see the note above; the asymmetry is deliberate, not an oversight.
  // biome-ignore lint/a11y/useAnchorContent: this anchor is a `render` target, not the final element — Base UI merges the Button's children ("My account") into it, so the rendered link is never empty.
  const accountLink = signedIn ? <a href="/login" /> : <Link href="/signup" />;

  return (
    <Button
      variant="ghost"
      className="rounded-full px-3 font-semibold sm:px-4"
      render={accountLink}
    >
      {signedIn ? "My account" : "Sign in"}
    </Button>
  );
}
