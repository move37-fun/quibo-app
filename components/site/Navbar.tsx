/** Site navbar — shared chrome on every page (home, About, trade/town).
 *  Brandmark + wordmark linking home, a "Sign in" link when accounts are lit,
 *  plus the "Check your refund" CTA.
 *  CTA is root-relative (`/#trades`) so it jumps to the homepage trade picker
 *  from any page, not just the homepage where the anchor lives. */

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";

export function Navbar() {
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
         * STATICALLY RENDERED, with no session read, ON PURPOSE. The trade and
         * town pages are ISR (`revalidate = 300`); reading cookies here to show
         * "My account" instead would opt every one of them out of that cache
         * for a single word. So it always says "Sign in", and /dashboard sends
         * an already-signed-in visitor where they belong.
         *
         * Gated on CUSTOMER_DASHBOARD_ENABLED rather than AUTH_SURFACE_ENABLED:
         * this is a customer surface, and when the customer dashboard is dark
         * signing in only degrades to /admin, which is no use to a subbie.
         */}
        {CUSTOMER_DASHBOARD_ENABLED && (
          <Button
            variant="ghost"
            className="rounded-full px-3 font-semibold sm:px-4"
            render={<Link href="/login" />}
          >
            Sign in
          </Button>
        )}
        <Button
          className="rounded-full px-4 font-bold sm:px-5"
          render={<Link href="/#trades" />}
        >
          Check your refund
        </Button>
      </div>
    </header>
  );
}
