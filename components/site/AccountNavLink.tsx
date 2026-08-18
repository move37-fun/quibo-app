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

  return (
    <Button
      variant="ghost"
      className="rounded-full px-3 font-semibold sm:px-4"
      render={<Link href={signedIn ? "/login" : "/signup"} />}
    >
      {signedIn ? "My account" : "Sign in"}
    </Button>
  );
}
