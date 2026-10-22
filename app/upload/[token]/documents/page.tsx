import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CaseDocumentsPage } from "@/components/case-journey/CaseDocumentsPage";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { redirectPaidCase } from "@/lib/upload/paid-case";

// Per-token live state (validity / single-use) — must never be cached.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Send us your paperwork | Quibo",
  description:
    "Securely send Quibo your CIS, bank and card statements on your own private link.",
  // No public/shared link should be indexed.
  robots: { index: false, follow: false },
};

/**
 * The consolidated Documents station of the stepped tokenised journey.
 *
 * SPLIT OFF `/upload/[token]` ON 15 SEP 2026 so the index route can become a
 * pure redirector: while `TOKEN_JOURNEY_STEPPED` is off, `/upload/[token]`
 * itself stays this station (see components/upload/CisStepBody.tsx, the
 * definition both routes share); once it is on, this segment is where the
 * redirector sends a subbie whose artefacts put them here.
 *
 * A paid case redirects to its final Form even if the stepped journey flag is
 * later disabled. Other links redirect to the flag-off Documents page.
 */
export default async function DocumentsStepPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const result = await getCisDocumentStore().resolveToken(token);

  // A guessed/bogus token should look like a page that doesn't exist (no info leak).
  if (result.status === "not_found") notFound();

  // "Where is my case?" — resolved through `findLeadForUnexpiredToken`, which
  // deliberately ignores `identity_claimed`: the subbie most in need of this rail
  // is the one who has ALREADY submitted, and resolveToken reports them as
  // `used`.
  const progressLeadId =
    result.status === "expired"
      ? null
      : await getCisDocumentStore().findLeadForUnexpiredToken(token);

  if (progressLeadId)
    await redirectPaidCase(
      progressLeadId,
      `/upload/${encodeURIComponent(token)}/return`,
    );

  if (!TOKEN_JOURNEY_STEPPED) redirect(`/upload/${encodeURIComponent(token)}`);

  return CaseDocumentsPage({
    leadId: progressLeadId,
    ownership: { kind: "token", token },
    expired: result.status === "expired",
  });
}
