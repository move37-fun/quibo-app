import { Check, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { getBankFeedProvider } from "@/lib/bank-feed/provider";

// Reflects a just-completed connection attempt — never cache.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Bank connection — Quibo",
  robots: { index: false, follow: false },
};

/**
 * Where app/api/bank-feed/callback sends the customer when the attended pull finishes.
 *
 * NOTE on routing: this static `result` segment sits alongside the dynamic
 * `app/connect/[token]`. Next resolves static segments first, so /connect/result reaches
 * this page rather than being read as a token — intentional, not an accident to "fix".
 *
 * Deliberately carries NO detail: only a `status` of connected|failed. The specific error
 * code lives on the connection row for ops, because provider errors can leak account
 * information and mean nothing to a subbie.
 */
export default async function ConnectResultPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  if (!getBankFeedProvider()) notFound();

  const { status } = await searchParams;
  const connected = status === "connected";

  return (
    <main className="relative min-h-dvh overflow-hidden">
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />

      <Navbar />

      <section className="mx-auto w-full max-w-xl px-5 py-16 sm:py-24">
        <div className="border-border bg-card rounded-3xl border p-8 text-center shadow-sm shadow-black/5">
          {/* Decorative brandmark — aria-hidden, since the heading below says which
              outcome this is. The failure state keeps its own icon rather than a tick:
              a "!" glyph read as punctuation at this size, and the two outcomes must
              not look alike on the screen that says whether anything was shared. */}
          <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full">
            {connected ? (
              <Check aria-hidden className="size-5" strokeWidth={3} />
            ) : (
              <TriangleAlert aria-hidden className="size-5" />
            )}
          </span>
          <h1 className="mt-4 text-2xl font-bold">
            {connected
              ? "Your bank is connected"
              : "We couldn't connect your bank"}
          </h1>
          <p className="text-muted-foreground mx-auto mt-3 max-w-sm text-sm">
            {connected
              ? "We've read your transactions and we're going through them now. We'll be in touch with what you can claim — nothing else for you to do."
              : "Nothing has been shared with us. This can happen if the connection was cancelled or timed out. Message Quibo and we'll send a fresh link."}
          </p>
        </div>

        <p className="text-muted-foreground/70 mt-5 text-center text-xs leading-relaxed">
          {connected
            ? "We don't keep a live connection to your account — we read your transactions once."
            : "Your bank login is never shared with Quibo."}
        </p>
      </section>

      <Footer />
    </main>
  );
}
