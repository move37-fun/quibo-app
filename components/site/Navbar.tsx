/** Site navbar — shared chrome on every page (home, About, trade/town).
 *  Brandmark + wordmark linking home, an account link when accounts are lit,
 *  plus the "Check your refund" CTA.
 *  CTA defaults to root-relative (`/#trades`) so it jumps to the homepage trade
 *  picker from any page. A page can override it for its own journey. */

import Link from "next/link";
import { AccountNavLink } from "@/components/site/AccountNavLink";
import { Button } from "@/components/ui/button";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { getSupabaseAnonConfig } from "@/lib/supabase/auth-server";

export function Navbar({
  ctaHref = "/#trades",
  ctaLabel = "Check your refund",
  hideAccountLink = false,
}: {
  ctaHref?: string;
  ctaLabel?: string;
  hideAccountLink?: boolean;
} = {}) {
  // Read at RENDER time, not module scope: a module-level read is captured once
  // and baked into any page Next prerenders (the trap that left the Sign in link
  // dead on six marketing pages — guarded by
  // test/runtime-env-pages-not-prerendered.test.ts).
  // `readEnv` never throws, so this is safe wherever the navbar renders.
  const supabase = getSupabaseAnonConfig();

  return (
    <header className="relative mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-5">
      <Link href="/" className="flex items-center gap-2">
        {/* biome-ignore lint/performance/noImgElement: fixed-size static brand SVG; next/image adds no value and would need dangerouslyAllowSVG */}
        <img src="/brandmark.svg" alt="Quibo home" className="h-8 w-8" />
        <span className="text-lg font-bold tracking-tight">Quibo</span>
      </Link>
      <div className="flex items-center gap-2 sm:gap-3">
        {/*
         * THE FRONT DOOR. /signup and /login previously linked only to EACH
         * OTHER — nothing in the navbar, the footer or the calculator mentioned
         * an account — so both were reachable only by typing the URL. Nobody
         * could have signed up even with the flag on.
         *
         * STILL NO SERVER-SIDE SESSION READ, for the original reason: the trade
         * and town pages are ISR (`revalidate = 300`), and reading cookies here
         * to pick a word would opt every one of them out of that cache. What
         * changed is only WHERE the word is chosen — `AccountNavLink` decides it
         * in the browser from the cookie, with no network call, so the label can
         * stop lying to a signed-in visitor without costing the cache. Both
         * branches render the same initial markup, so the cached HTML is
         * identical either way.
         *
         * The href now DIFFERS by session state: /signup for a visitor, /login
         * once a session is found. Both redirect an authenticated visitor to
         * their own home per role, so that decision still belongs to the server
         * and never to the browser (see AccountNavLink's doc). Sending a
         * signed-out visitor to /login was the funnel bug — that door pins
         * shouldCreateUser: false, so a first-time address got a 422 and copy
         * blaming the address, from the only account link on every page here.
         *
         * Gated on CUSTOMER_DASHBOARD_ENABLED rather than AUTH_SURFACE_ENABLED:
         * this is a customer surface, and when the customer dashboard is dark
         * signing in only degrades to /admin, which is no use to a subbie.
         */}
        {!hideAccountLink &&
          CUSTOMER_DASHBOARD_ENABLED &&
          (supabase ? (
            <AccountNavLink url={supabase.url} anonKey={supabase.anonKey} />
          ) : (
            // Supabase unconfigured (local dev without .dev.vars, or a build-time
            // render): no cookie can be read, so the signed-out wording is the
            // honest one. Its href must MATCH AccountNavLink's own signed-out
            // branch — the two must agree on the first paint, which is what
            // Navbar.test.tsx pins, so this is /signup for the same reason.
            <Button
              variant="ghost"
              className="rounded-full px-3 font-semibold sm:px-4"
              render={<Link href="/signup" />}
            >
              Sign in
            </Button>
          ))}
        <Button
          className="rounded-full px-4 font-bold sm:px-5"
          render={<Link href={ctaHref} />}
        >
          {ctaLabel}
        </Button>
      </div>
    </header>
  );
}
