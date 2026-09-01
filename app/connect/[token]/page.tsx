import { Check } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BANK_FEED_PROVIDER_NAME } from "@/config/bank-feed";
import { getBankFeedProvider } from "@/lib/bank-feed/provider";
import { getBankFeedStore } from "@/lib/bank-feed/store";

// Per-token live state (validity / single-use) — must never be cached.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Connect your bank — Quibo",
  description:
    "Securely connect your bank through UK Open Banking so Quibo can find your claimable expenses.",
  // No private link should be indexed.
  robots: { index: false, follow: false },
};

/**
 * Friendly panel for an expired or already-used link (not a 404 — the link was real, so we
 * explain rather than alarm). A genuinely unknown token 404s instead. Mirrors the same
 * component in app/upload/[token]/page.tsx.
 */
function MessagePanel({ title, body }: { title: string; body: string }) {
  return (
    <div className="border-border bg-card rounded-3xl border p-8 text-center shadow-sm shadow-black/5">
      {/* Decorative brandmark — aria-hidden, since {title} states the outcome. */}
      <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full">
        <Check aria-hidden className="size-5" strokeWidth={3} />
      </span>
      <h2 className="mt-4 text-xl font-bold">{title}</h2>
      <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
        {body}
      </p>
    </div>
  );
}

/**
 * The consent explainer.
 *
 * This exists for legal reasons as much as UX ones: the customer should understand what
 * they are about to authorise, and who the provider is, BEFORE being bounced to their bank.
 * Quibo is a data recipient here, not the regulated party — the consent itself is given on
 * the provider's screen (see docs/bank-feed-aggregator.md).
 *
 * The provider is NAMED from config rather than hard-coded. Telling a customer they are
 * about to be handed to one FCA-regulated firm and then sending them to a different one
 * is exactly the kind of inaccuracy this panel exists to prevent — and it nearly happened
 * when TrueLayer declined and Plaid took over.
 */
function ConsentPanel({ token }: { token: string }) {
  return (
    <div className="border-border bg-card rounded-3xl border p-8 shadow-sm shadow-black/5">
      <h2 className="text-xl font-bold">What happens next</h2>
      <ol className="text-muted-foreground mt-4 list-decimal space-y-3 pl-5 text-sm">
        <li>
          You&apos;ll be taken to <strong>{BANK_FEED_PROVIDER_NAME}</strong>, an
          FCA-regulated Open Banking provider, to pick your bank.
        </li>
        <li>
          You log in with your own bank — <strong>never with us</strong>. We
          never see your banking password.
        </li>
        <li>
          Your bank shows you exactly what you&apos;re sharing and asks you to
          approve it.
        </li>
        <li>
          We read your transactions <strong>once</strong> to find the expenses
          you can claim. We don&apos;t keep a live connection to your account.
        </li>
      </ol>

      <p className="text-muted-foreground mt-5 text-sm">
        We only read transactions — we can never move money, and the connection
        closes as soon as we&apos;ve read them.
      </p>

      {/* A plain link, not a fetch: /start 302s the browser onward to the bank. */}
      <Button
        size="lg"
        className="w-full mt-6"
        render={
          <a href={`/api/bank-feed/start?token=${encodeURIComponent(token)}`} />
        }
      >
        Connect my bank →
      </Button>
    </div>
  );
}

export default async function ConnectPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  // While the feed is gated off the page should not exist at all.
  if (!getBankFeedProvider()) notFound();

  const { token } = await params;
  const result = await getBankFeedStore().resolveLink(token);

  // A guessed/bogus token should look like a page that doesn't exist (no info leak).
  if (result.status === "not_found") notFound();

  return (
    <main className="relative min-h-dvh overflow-hidden">
      {/* Signature glow — anchored to the very top, behind the navbar. */}
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />

      <Navbar />

      <section className="relative">
        <div className="relative mx-auto w-full max-w-3xl px-5 pt-10 pb-4 text-center sm:pt-16">
          <Badge
            variant="outline"
            className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest"
          >
            Secure bank connection
          </Badge>
          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            Connect your bank
          </h1>
          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            This is a private, one-time link. One secure connection and
            we&apos;ll find the expenses you can claim.
          </p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-xl px-5 py-10 sm:py-14">
        {result.status === "valid" ? (
          // Only the opaque token crosses to the client — never lead_id or any PII.
          <ConsentPanel token={token} />
        ) : result.status === "expired" ? (
          <MessagePanel
            title="This link has expired"
            body="For your security, connection links only last a few days. Ask Quibo for a fresh one and we'll sort it."
          />
        ) : (
          <MessagePanel
            title="Thanks — your bank is already connected"
            body="This link has already been used. If you think something's missing, just message Quibo."
          />
        )}

        <p className="text-muted-foreground/70 mt-5 text-center text-xs leading-relaxed">
          Your data is encrypted and only used to check your CIS refund. Never
          share this link with anyone else.
        </p>
      </section>

      <Footer />
    </main>
  );
}
