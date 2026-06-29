/** Site footer — shared chrome on every page (home, About, trade/town).
 *  Legal/compliance line: estimate disclaimer, the free-HMRC-route, the flat-fee /
 *  14-day cancellation terms, privacy, and ICO registration. */

import Link from "next/link";

export function Footer() {
  return (
    <footer className="border-border border-t">
      <div className="mx-auto w-full max-w-3xl px-5 py-8">
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- fixed-size static brand SVG; next/image adds no value and would need dangerouslyAllowSVG */}
          <img src="/brandmark.svg" alt="" className="h-6 w-6" />
          <span className="font-bold tracking-tight">Quibo</span>
        </div>

        <p className="text-muted-foreground/70 mt-4 text-xs leading-relaxed">
          Figures shown are conservative estimates, not tax advice or a guarantee
          of a refund — your final figure is subject to HMRC review. Quibo is
          software that helps you prepare and file your own claim; we are not a
          tax agent and the refund is always paid to your own account. We charge a
          flat fee on success — never a percentage — and you can cancel within 14
          days. You can claim a CIS refund yourself for free at gov.uk. Quibo is
          registered with the ICO (data protection).
        </p>

        <nav className="text-muted-foreground/70 mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs">
          <Link href="/privacy" className="hover:text-foreground underline-offset-4 hover:underline">
            Privacy
          </Link>
          <Link href="/terms" className="hover:text-foreground underline-offset-4 hover:underline">
            Terms (incl. 14-day cancellation)
          </Link>
          <a
            href="https://www.gov.uk/what-you-must-do-as-a-cis-subcontractor"
            className="hover:text-foreground underline-offset-4 hover:underline"
            rel="nofollow noopener"
            target="_blank"
          >
            Claim free at gov.uk
          </a>
        </nav>
      </div>
    </footer>
  );
}
