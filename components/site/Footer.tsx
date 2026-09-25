/** Site footer — shared chrome on every page (home, About, trade/town).
 *  Multi-column nav (brand, calculators, company, legal) over the legal /
 *  compliance line: estimate disclaimer, the free-HMRC-route, the flat-fee /
 *  14-day cancellation terms, privacy, and ICO registration. */

import Link from "next/link";
import { CookieSettingsLink } from "@/components/consent/CookieSettingsLink";
import { TRADES } from "@/config/trades";

// "Pricing" points at /terms, NOT at a "/#pricing" anchor. The home page's
// pricing section was removed on 2026-09-07 (Rich's 4 Sep mockup has none), which
// deleted that anchor — and a footer link to a missing anchor silently lands the
// subbie at the top of the page with no idea why. /terms is the better target
// anyway: its "When we charge" section is the complete, binding statement of the
// fee, so this link cannot drift out from under the price the way an anchor into
// marketing copy can. The bands themselves are still published on the home page,
// in the "What does it cost?" FAQ.
const COMPANY_LINKS = [
  { label: "About", href: "/about" },
  { label: "How it works", href: "/#how-it-works" },
  { label: "Pricing", href: "/terms" },
  { label: "FAQ", href: "/#faq" },
];

const LEGAL_LINKS = [
  { label: "Privacy Policy", href: "/privacy" },
  { label: "Terms & Conditions", href: "/terms" },
  { label: "Cookie Policy", href: "/cookie-policy" },
];

const linkClass =
  "text-muted-foreground hover:text-foreground underline-offset-4 hover:underline";
const headingClass = "mb-4 text-sm font-semibold uppercase tracking-wide";

export function Footer({ waitlist = false }: { waitlist?: boolean }) {
  const year = new Date().getFullYear();

  if (waitlist)
    return (
      <footer className="border-border border-t">
        <div className="mx-auto w-full max-w-5xl px-5 py-10">
          <Link href="/" className="flex items-center gap-2">
            {/* biome-ignore lint/performance/noImgElement: fixed-size static brand SVG */}
            <img src="/brandmark.svg" alt="" className="h-7 w-7" />
            <span className="text-lg font-bold tracking-tight">Quibo</span>
          </Link>
          <p className="text-muted-foreground mt-3 text-sm">
            CIS tax refunds for UK trades. You can claim a CIS refund yourself
            for free at gov.uk.
          </p>
          <nav aria-label="Legal" className="mt-5 flex flex-wrap gap-5 text-sm">
            <Link href="/privacy" className={linkClass}>
              Privacy Policy
            </Link>
            <Link href="/cookie-policy" className={linkClass}>
              Cookie Policy
            </Link>
            <CookieSettingsLink className={linkClass} />
          </nav>
          <div className="border-border mt-8 border-t pt-6 text-muted-foreground/70 text-sm">
            <p>© {year} Quibo. A product of Allen Living Limited.</p>
          </div>
        </div>
      </footer>
    );

  return (
    <footer className="border-border border-t">
      <div className="mx-auto w-full max-w-5xl px-5 py-12">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {/* Brand */}
          <div>
            <Link href="/" className="flex items-center gap-2">
              {/* biome-ignore lint/performance/noImgElement: fixed-size static brand SVG; next/image adds no value and would need dangerouslyAllowSVG */}
              <img src="/brandmark.svg" alt="" className="h-7 w-7" />
              <span className="text-lg font-bold tracking-tight">Quibo</span>
            </Link>
            <p className="text-muted-foreground mt-4 text-sm">
              CIS tax refunds for UK trades.
            </p>
          </div>

          {/* Calculators — driven by the single TRADES source of truth. */}
          <div>
            <h2 className={headingClass}>Calculators</h2>
            <ul className="text-sm font-medium">
              {TRADES.map((t) => (
                <li key={t.id} className="mb-3">
                  <Link
                    href={`/${t.slug}`}
                    className={`${linkClass} capitalize`}
                  >
                    {t.plural}
                  </Link>
                </li>
              ))}
              {/* No "All trades" entry: its only destination was the homepage
                  trade picker, and that section is gone (Rich, 4 Sep 2026 — the
                  landing page asks for no trade). The list above already names
                  every trade including the catch-all, so the link was redundant
                  even before it went dead. */}
            </ul>
          </div>

          {/* Company */}
          <div>
            <h2 className={headingClass}>Company</h2>
            <ul className="text-sm font-medium">
              {COMPANY_LINKS.map((l) => (
                <li key={l.href} className="mb-3">
                  <Link href={l.href} className={linkClass}>
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Legal */}
          <div>
            <h2 className={headingClass}>Legal</h2>
            <ul className="text-sm font-medium">
              {LEGAL_LINKS.map((l) => (
                <li key={l.href} className="mb-3">
                  <Link href={l.href} className={linkClass}>
                    {l.label}
                  </Link>
                </li>
              ))}
              <li className="mb-3">
                <a
                  href="https://www.gov.uk/what-you-must-do-as-a-cis-subcontractor"
                  className={linkClass}
                  rel="nofollow noopener"
                  target="_blank"
                >
                  Claim free at gov.uk
                </a>
              </li>
              <li className="mb-3">
                <CookieSettingsLink className={linkClass} />
              </li>
            </ul>
          </div>
        </div>

        {/* Legal/compliance disclaimer — kept verbatim. */}
        <p className="text-muted-foreground/70 mt-10 max-w-3xl text-xs leading-relaxed">
          Figures shown are conservative estimates, not tax advice or a
          guarantee of a refund: your final figure is subject to HMRC review.
          Quibo is software that helps you prepare and file your own claim; we
          are not a tax agent and the refund is always paid to your own account.
          We charge a fixed fee, never a percentage, and you can cancel for a
          full refund any time before you download your return. You can claim a
          CIS refund yourself for free at gov.uk. Quibo is registered with the
          ICO (data protection).
        </p>

        <div className="border-border mt-8 border-t pt-6">
          <span className="text-muted-foreground/70 text-sm">
            © {year} Quibo. CIS tax refunds for UK trades.
          </span>
          {/* Legal-entity line — makes the Quibo brand ↔ Allen Living Limited link
              evident site-wide (required for Meta WhatsApp branding-consistency review). */}
          <span className="text-muted-foreground/70 mt-2 block text-sm">
            Quibo is a product of Allen Living Limited (registered in England
            &amp; Wales, Companies House number 14787139).
          </span>
        </div>
      </div>
    </footer>
  );
}
