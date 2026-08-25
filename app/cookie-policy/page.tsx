/**
 * Cookie Policy — static, prose-only page mirroring app/privacy/page.tsx and
 * app/terms/page.tsx (same wrapper, hero, and alternating section banding).
 *
 * ⚠️ TEMPLATE COPY, NOT LEGAL ADVICE. Plain-English description of how the
 * product uses cookies + the Meta Pixel today; MUST be reviewed by a solicitor
 * before launch (tracked with the /terms + /privacy legal review).
 *
 * The cookie names and expiries here are reconciled to the real code:
 * quibo_consent + COOKIE_MAX_AGE_DAYS = 182 ≈ 6 months (config/consent.ts), and
 * the two session cookies in lib/session.ts — qb_sid (strictly necessary, set at
 * capture) and qb_asid (analytics, set only on consent). This page is the
 * declaration those two are lawful under, so if either changes name, lifetime or
 * purpose, change it HERE in the same commit: an undeclared cookie is a PECR
 * problem however well the code behaves.
 * Content only — no consent hook, no pixel, no scripts on this page.
 */

import type { Metadata } from "next";
import Link from "next/link";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";

// Rendered per request, never prerendered. The Navbar's account link renders
// behind CUSTOMER_DASHBOARD_ENABLED, a Worker var that does not exist during
// `next build` — prerendering this page would bake the flag as false and drop
// the only way into an account. See components/site/Navbar.tsx.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Cookie Policy — Quibo",
  description:
    "How Quibo uses cookies and the Meta Pixel: strictly necessary vs analytics & advertising cookies, what the Meta Pixel does, and how to change your choice at any time.",
};

// Stamped once, at build time, from the date the page is rendered into the
// bundle — so it reflects when this policy was last published, not when a
// visitor happens to view it. Formatted as a UK date, e.g. "30 June 2026".
const LAST_UPDATED = new Date().toLocaleDateString("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

export default function CookiePolicy() {
  return (
    <main className="relative min-h-dvh overflow-hidden">
      {/* Signature glow — anchored to the very top of the page so it sits
          behind the navbar too, not just the hero below it. */}
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />

      {/* ── Header ──────────────────────────────────────────────── */}
      <Navbar />

      {/* ── Hero ────────────────────────────────────────────────── */}
      <section className="relative">
        <div className="relative mx-auto w-full max-w-3xl px-5 pt-10 pb-4 sm:pt-16">
          <h1 className="text-4xl font-bold sm:text-6xl">Cookie Policy</h1>

          <p className="text-muted-foreground mt-3 text-sm">
            Last updated: {LAST_UPDATED}
          </p>

          <p className="text-muted-foreground mt-5 max-w-xl text-lg">
            This policy explains how Quibo uses cookies and similar technologies
            on quibo.co.uk. Quibo is a product of Allen Living Limited
            (Companies House 14787139), registered with the Information
            Commissioner&apos;s Office (registration ZC177345).
          </p>
        </div>
      </section>

      {/* ── What cookies are ────────────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">What cookies are</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          Cookies are small text files stored on your device when you visit a
          website. They let a site remember your actions and preferences.
          Similar technologies such as tracking pixels work in a comparable way.
          We group everything we use into the two categories below.
        </p>
      </section>

      {/* ── The cookies we use ──────────────────────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">The cookies we use</h2>
          <p className="text-muted-foreground mt-4 max-w-xl">
            <strong>Strictly necessary</strong> — always on. These make the site
            work. They can&apos;t be switched off, and we don&apos;t need your
            consent for them because the site can&apos;t run without them. There
            are two, plus one thing that isn&apos;t a cookie at all:
          </p>
          <ul className="text-muted-foreground mt-4 max-w-xl list-disc space-y-2 pl-5">
            <li>
              <strong>quibo_consent</strong> — records your cookie choice so we
              don&apos;t ask again on every page. Lasts 6 months (182 days).
            </li>
            <li>
              <strong>qb_sid</strong> — set only when you submit your details to
              get your exact figure, never just for browsing. It links your
              claim to this browser, so that when you send us your bank
              statements we can attach them to the right claim. Deleted when you
              close your browser.
            </li>
            <li>
              A copy of your calculator progress, kept in your browser&apos;s
              session storage so that reloading the page doesn&apos;t lose it.
              That copy never leaves your device and is cleared when you close
              the tab.
            </li>
          </ul>
          <p className="text-muted-foreground mt-6 max-w-xl">
            <strong>Analytics &amp; advertising</strong> — off until you turn
            them on. These help us understand how people find and use Quibo, and
            measure the performance of our advertising. They only run if you
            accept them, and you can change your mind at any time. This category
            is:
          </p>
          <ul className="text-muted-foreground mt-4 max-w-xl list-disc space-y-2 pl-5">
            <li>
              <strong>qb_asid</strong> — set only if you accept this category.
              It joins up the pages you see within a single visit, so we can
              tell where people get stuck. Deleted when you close your browser.
              If you don&apos;t accept, it is never set: we still count the
              visit, but we can&apos;t link it to anything else you do.
            </li>
            <li>The Meta (Facebook) Pixel — see below.</li>
          </ul>
        </div>
      </section>

      {/* ── The Meta Pixel ──────────────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">The Meta Pixel</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          If, and only if, you accept analytics &amp; advertising cookies, we
          load the Meta Pixel. It tells us when a visit or a sign-up came from
          one of our Facebook or Instagram adverts, so we can see which adverts
          work and stop paying for the ones that don&apos;t.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          We do not send Meta any of your financial information through the
          Pixel. It never receives your income, your CIS deductions, or any
          refund estimate. If you don&apos;t accept analytics &amp; advertising
          cookies, the Meta Pixel does not load at all.
        </p>
      </section>

      {/* ── Your choices ────────────────────────────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">
            Your choices, and how to change them
          </h2>
          <p className="text-muted-foreground mt-3 max-w-xl">
            When you first visit Quibo you&apos;re asked to accept or reject
            analytics &amp; advertising cookies. Rejecting is as easy as
            accepting. Strictly necessary cookies aren&apos;t part of that
            choice because the site needs them to work.
          </p>
          <p className="text-muted-foreground mt-4 max-w-xl">
            You can change your choice at any time using the &quot;Cookie
            settings&quot; link on the site, which reopens the cookie banner.
            You can also block or delete cookies in your browser settings,
            though doing so may stop parts of the site working.
          </p>
        </div>
      </section>

      {/* ── More information ────────────────────────────────────── */}
      {/* py-14 (not pb-14 like the privacy page's final section): this section
          follows a TINTED band, so it needs its own top padding to keep the
          heading off the coloured edge — matching every other tinted→plain
          transition on the page. */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">More information</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          For how we handle your personal data more generally, see our{" "}
          <Link href="/privacy" className="underline underline-offset-4">
            Privacy Policy
          </Link>
          . You can also learn about your data-protection rights, or raise a
          concern, with the Information Commissioner&apos;s Office at{" "}
          <a
            href="https://ico.org.uk"
            className="underline underline-offset-4"
            rel="nofollow noopener"
            target="_blank"
          >
            ico.org.uk
          </a>
          .
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          If you have any questions about this policy, contact us at{" "}
          <a
            href="mailto:hello@quibo.co.uk"
            className="underline underline-offset-4"
          >
            hello@quibo.co.uk
          </a>
          .
        </p>
      </section>

      {/* ── Footer ─────────────────────────────────────────────── */}
      <Footer />
    </main>
  );
}
