import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { getCisDocumentStore } from "@/lib/cis-documents/store";

// Per-token live state (validity / expiry) — must never be cached.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Send us your paperwork | Quibo",
  description:
    "Securely send Quibo the bank and credit card statements behind your CIS refund.",
  // No public or shared link should be indexed.
  robots: { index: false, follow: false },
};

/**
 * A COMPATIBILITY DOOR, NOT A STEP — and since 22 Sep 2026 that is true in BOTH
 * worlds rather than only the stepped one.
 *
 * This URL was a real page from 14 Sep 2026, when bank statements were split out
 * of /upload/[token] so the rail's two document stations each had a page. Both
 * halves of that premise have since gone: the five-station rail (#586) collapsed
 * them into ONE `documents` station, and the consolidated `DocumentUploadCard`
 * takes all three file families at once. So there is one Documents page again,
 * and this path now only forwards to it — keeping old texts, bookmarks and open
 * tabs working, which is the entire reason the route still exists.
 *
 * ⚠️ THE TARGET DIFFERS BY FLAG, BECAUSE THE PAGES DO. With `TOKEN_JOURNEY_STEPPED`
 * on, the Documents station is /upload/[token]/documents and /upload/[token] is a
 * redirector; with it off, /upload/[token] IS the Documents page. New Facebook
 * links use /documents directly; that route forwards to /upload/[token] while
 * the flag is off. This compatibility door still chooses the serving URL itself.
 *
 * ⛔ TOKEN VALIDATION STAYS ABOVE THE REDIRECT. A guessed credential must look
 * like a page that does not exist, and a redirect is itself an answer: bouncing
 * an unknown token onward would confirm the route while telling the guesser the
 * shape of the journey.
 *
 * ⛔ AND NO `recordStationVisit` HERE. `redirect()` throws, so a visit recorded
 * on this line would count a request that never rendered anything, inflating the
 * Documents drop-off metric in the direction that looks like success — the same
 * fix already applied to this file on 15 Sep 2026 and to the index page. The page
 * this forwards to records the visit it actually serves.
 *
 * This route needs no addition to CONSENT.CREDENTIAL_ROUTE_PREFIXES: that list
 * matches on the `/upload` prefix, so analytics suppression is inherited.
 */
export default async function BankUploadPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const result = await getCisDocumentStore().resolveToken(token);

  // A guessed token should look like a page that does not exist.
  if (result.status === "not_found") notFound();

  const documentsPath = TOKEN_JOURNEY_STEPPED
    ? `/upload/${encodeURIComponent(token)}/documents`
    : `/upload/${encodeURIComponent(token)}`;
  redirect(documentsPath);
}
