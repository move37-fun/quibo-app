import type { Metadata } from "next";
import { ContactForm } from "@/components/contact/ContactForm";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Badge } from "@/components/ui/badge";

// Rendered per request, never prerendered. The Navbar's account link renders
// behind CUSTOMER_DASHBOARD_ENABLED, a Worker var that does not exist during
// `next build` — prerendering this page would bake the flag as false and drop
// the only way into an account. See components/site/Navbar.tsx.
export const dynamic = "force-dynamic";

// Static route: a fixed `contact` segment, which takes precedence over the
// dynamic `[slug]` trade pages, so there's no publish/notFound gate here.
export const metadata: Metadata = {
  title: "Contact Quibo — get in touch",
  description:
    "Got a question about claiming back your CIS tax? Drop us a message and a real person will get back to you, usually within a working day.",
};

export default function Contact() {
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
        <div className="relative mx-auto w-full max-w-3xl px-5 pt-10 pb-4 text-center sm:pt-16">
          <Badge
            variant="outline"
            className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest"
          >
            Contact Quibo
          </Badge>

          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            Get in touch
          </h1>

          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            Got a question before you get started? Send us a message and a real
            person will get back to you — usually within a working day. No bots,
            no call centre.
          </p>
        </div>
      </section>

      {/* ── Form ────────────────────────────────────────────────── */}
      <section className="mx-auto w-full max-w-xl px-5 py-10 sm:py-14">
        <ContactForm />
        <p className="text-muted-foreground/70 mt-5 text-center text-xs leading-relaxed">
          {/* TODO(aaron): confirm regulated claim — keep this to "we'll reply",
              never a promise of a refund or tax outcome. */}
          We&apos;ll only use your details to reply to your enquiry. Checking
          your refund estimate is always free — you don&apos;t need to contact
          us to try it.
        </p>
      </section>

      {/* ── Footer ─────────────────────────────────────────────── */}
      <Footer />
    </main>
  );
}
