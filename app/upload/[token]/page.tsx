import { Check } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StatementUploadForm } from "@/components/bank-statements/StatementUploadForm";
import { CisUploadForm } from "@/components/cis-documents/CisUploadForm";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Badge } from "@/components/ui/badge";
import { CaseProgress } from "@/components/upload/CaseProgress";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { caseStageFrom } from "@/lib/case-status/progress";
import { loadCaseArtefacts } from "@/lib/case-status/store";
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

export default async function UploadPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const result = await getCisDocumentStore().resolveToken(token);

  // A guessed/bogus token should look like a page that doesn't exist (no info leak).
  if (result.status === "not_found") notFound();

  // "Where is my case?" — the gap Aaron raised on 3 Jul 2026. Resolved through
  // `findLeadForUnexpiredToken`, which deliberately ignores `submitted_at`: the
  // subbie most in need of this panel is the one who has ALREADY submitted, and
  // resolveToken reports them as `used`.
  //
  // Null at any step means no panel, never a default one. An unreadable count
  // set would render as "we're waiting for your documents", which to someone who
  // uploaded last week reads as though we lost them.
  const progressLeadId =
    result.status === "expired"
      ? null
      : await getCisDocumentStore().findLeadForUnexpiredToken(token);
  const artefacts = progressLeadId
    ? await loadCaseArtefacts(progressLeadId)
    : null;
  const stage = artefacts ? caseStageFrom(artefacts) : null;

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
          {/* NB "one-time" was true when the page only carried the single-use CIS
              submission; the bank-statement section below is repeatable, so the copy
              now promises privacy rather than a single use it no longer has. */}
          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            This is your own private link. Add your details, your CIS statements
            and your bank statements below, and we&apos;ll check your refund.
          </p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-xl px-5 py-10 sm:py-14">
        {/* Above the forms on purpose: someone returning to this link is here to
            find out where their case stands, not to upload again. Absent
            entirely when the stage could not be established — see the null
            handling above. */}
        {stage && (
          <div className="mb-10">
            <CaseProgress stage={stage} />
          </div>
        )}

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

        {/*
          Bank statements — the SAME link, a second and independent submission.

          Shown for `valid` AND `used`, and deliberately not for `expired`. Single-use
          is a property of the CIS submission (it carries UTR/NI/DOB and is claimed
          atomically), not of the link: bank statements are explicitly repeatable, one
          batch per account. So a subbie who has already sent their CIS documents must
          still be able to send statements through the link they were given, rather
          than being told the door is shut and needing a fresh one nobody knows to mint.
          Expiry is what bounds this, and it applies to both halves.

          This is why it lives on the existing link rather than a second one: on live,
          46 of 47 minted links expired unused, so asking this cohort to complete two
          separate web journeys would multiply the drop-off rather than fix the gap.
        */}
        {result.status !== "expired" && (
          <div className="border-border mt-10 border-t pt-10">
            <StatementUploadForm ownership={{ kind: "token", token }} />
          </div>
        )}

        {/*
          The way OUT of this page. It was a cul-de-sac: a subbie who uploaded
          through a staff-minted link had no route into an account, so the only
          place they could ever check their case was by keeping this URL.

          Shown only when accounts are lit, and only for a lead we resolved —
          a link to sign in is useless on an expired token where we cannot even
          say whose case it is.

          POINTS AT /signup, and used to point at /login on the reasoning that
          "this subbie already exists as a lead". That conflated two different
          records: a `leads` row is not an `auth.users` account, and this page's
          audience is precisely the imported cohort that has never had one (28 of
          31 live leads arrived from Meta or a CSV, so no account exists to sign
          in to). /login therefore answered them with 422 otp_disabled. /signup
          creates the account, and emails a plain sign-in link to anyone who
          turns out to have one already, so it is correct for both.
        */}
        {CUSTOMER_DASHBOARD_ENABLED && progressLeadId && (
          <p className="text-muted-foreground mt-8 text-center text-sm">
            Want to follow your claim without this link?{" "}
            <Link href="/signup" className="text-foreground underline">
              Sign in
            </Link>{" "}
            with the email address you gave us.
          </p>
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
