import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CisUploadForm } from "@/components/cis-documents/CisUploadForm";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Badge } from "@/components/ui/badge";
import { getCisDocumentStore } from "@/lib/cis-documents/store";

// Per-token live state (validity / single-use) — must never be cached.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Upload your CIS documents — Quibo",
  description:
    "Securely send Quibo your UTR, National Insurance number and CIS statements.",
  // No public/shared link should be indexed.
  robots: { index: false, follow: false },
};

// Friendly, reassuring panel for an expired or already-used link (not a 404 — the link
// was real, so we explain rather than alarm). A genuinely unknown token 404s instead.
function MessagePanel({ title, body }: { title: string; body: string }) {
  return (
    <div className="border-border bg-card rounded-3xl border p-8 text-center shadow-sm shadow-black/5">
      <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full text-lg font-bold">
        ✓
      </span>
      <h2 className="mt-4 text-xl font-bold">{title}</h2>
      <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
        {body}
      </p>
    </div>
  );
}

export default async function UploadPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const result = await getCisDocumentStore().resolveToken(token);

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
            Secure upload
          </Badge>
          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            Send us your CIS documents
          </h1>
          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            This is a private, one-time link. Add your details and statements
            below and we&apos;ll check your CIS refund.
          </p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-xl px-5 py-10 sm:py-14">
        {result.status === "valid" ? (
          // Only the opaque token crosses to the client — never lead_id or any PII.
          <CisUploadForm token={token} />
        ) : result.status === "expired" ? (
          <MessagePanel
            title="This link has expired"
            body="For your security, upload links only last a few days. Ask Quibo for a fresh one and we'll sort it."
          />
        ) : (
          <MessagePanel
            title="Thanks — we've already got your documents"
            body="This link has already been used. If you think something's missing, just message Quibo."
          />
        )}

        <p className="text-muted-foreground/70 mt-5 text-center text-xs leading-relaxed">
          Your details are encrypted and only used to check your CIS refund.
          Never share this link with anyone else.
        </p>
      </section>

      <Footer />
    </main>
  );
}
