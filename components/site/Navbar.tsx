/** Site navbar — shared chrome on every page (home, About, trade/town).
 *  Brandmark + wordmark linking home, plus the "Check your refund" CTA.
 *  CTA is root-relative (`/#trades`) so it jumps to the homepage trade picker
 *  from any page, not just the homepage where the anchor lives. */

import Link from "next/link";
import { Button } from "@/components/ui/button";

export function Navbar() {
  return (
    <header className="relative mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-5">
      <Link href="/" className="flex items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- fixed-size static brand SVG; next/image adds no value and would need dangerouslyAllowSVG */}
        <img src="/brandmark.svg" alt="Quibo home" className="h-8 w-8" />
        <span className="text-lg font-bold tracking-tight">Quibo</span>
      </Link>
      <Button
        className="rounded-full px-4 font-bold sm:px-5"
        render={<Link href="/#trades" />}
      >
        Check your refund
      </Button>
    </header>
  );
}
