import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { CisStepBody } from "@/components/upload/CisStepBody";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { recordStationVisit } from "@/lib/events/station-visit";
import { loadJourneyHeader } from "@/lib/journey/header";
import {
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
  stepPathFor,
} from "@/lib/journey/stations";
import { redirectTargetForStep } from "@/lib/journey/step-guard";
import { getLeadStore } from "@/lib/leads/store";
import { hasPersistedBankStatements } from "@/lib/upload/statement-presence";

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
 * ⛔ GATED ON THE FLAG, FIRST, BEFORE ANY OTHER WORK. Reachable directly (not
 * only via redirect) whenever the flag is on, so it must 404 the same way the
 * redirector's other targets already do while the flag is off — the route
 * exists in the tree either way, and only the flag decides whether it answers.
 */
export default async function CisStepPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!TOKEN_JOURNEY_STEPPED) notFound();

  const { token } = await params;
  const result = await getCisDocumentStore().resolveToken(token);

  // A guessed/bogus token should look like a page that doesn't exist (no info leak).
  if (result.status === "not_found") notFound();

  // "Where is my case?" — resolved through `findLeadForUnexpiredToken`, which
  // deliberately ignores `submitted_at`: the subbie most in need of this rail
  // is the one who has ALREADY submitted, and resolveToken reports them as
  // `used`.
  const progressLeadId =
    result.status === "expired"
      ? null
      : await getCisDocumentStore().findLeadForUnexpiredToken(token);

  // Records that the step was opened, which no artefact can show.
  if (progressLeadId) await recordStationVisit(progressLeadId, "documents");

  const artifacts = progressLeadId
    ? await loadCaseArtefacts(progressLeadId)
    : null;
  const taxYear = progressLeadId
    ? await getLeadStore().taxYearFor(progressLeadId)
    : null;
  // Null without a lead (an expired token), which is the one case where there is
  // nobody to greet and no figure to quote.
  const header = progressLeadId
    ? await loadJourneyHeader(progressLeadId)
    : null;
  const bankStatementsReceived = progressLeadId
    ? await hasPersistedBankStatements(getBankStatementStore(), progressLeadId)
    : false;

  // ⛔ NAVIGATION RULE: a request for a station AHEAD of the subbie's actual
  // position redirects to where they really are; one BEHIND it is served,
  // because going back (sending another CIS statement later) is legitimate.
  // `TOKEN_JOURNEY_STEPPED` is already guaranteed true here (the guard at the
  // top of this function already 404s otherwise), so only `artifacts` gates
  // this. `redirect()` throws `NEXT_REDIRECT` and must stay outside any
  // try/catch — there is none here.
  if (artifacts) {
    const target = redirectTargetForStep(
      "documents",
      positionFromArtifacts(artifacts),
      token,
    );
    if (target) redirect(target);
  }

  // `unreadable` when a lead exists but the counts failed, so the rail draws
  // nothing rather than claiming we are still waiting for documents.
  const knowledge = progressLeadId
    ? artifacts
      ? ({ kind: "known", artifacts } as const)
      : ({ kind: "unreadable" } as const)
    : ({ kind: "no_lead" } as const);
  // THE PAGE PARTICIPATES, exactly as the index page's own rail did.
  // `furthestPosition` takes the later of the two, so the rail never walks
  // backwards for a subbie whose artefacts are already ahead.
  const stations = artifacts
    ? journeyStationsFrom(
        knowledge,
        furthestPosition("documents", positionFromArtifacts(artifacts)),
        {
          formReachable: PAPER_POST_FLOW_ENABLED,
          stepped: true,
          // The page you are ON. The position above stays the furthest the case
          // has reached, so the rail is still monotone; this is what stops it
          // lighting a station you are not standing on.
          here: "documents",
          nav: { kind: "token", token, here: "documents" },
        },
      )
    : null;

  return (
    <main className="relative min-h-dvh overflow-hidden">
      {/* Signature glow — anchored to the very top, behind the navbar. */}
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />

      <Navbar />

      <CisStepBody
        token={token}
        status={result.status}
        stations={stations}
        header={header}
        statementBatchReceived={bankStatementsReceived}
        taxYear={taxYear}
        reviewHref={
          stepPathFor("ai_review", token, {
            stepped: true,
            formReachable: PAPER_POST_FLOW_ENABLED,
          }) ?? undefined
        }
        // ⛔ NO `nextHref`, WHICH IS NOT THE SAME AS PASSING `null`. Omitted
        // leaves the list's own "Check what we found" anchor, which is what
        // this page has always shown; `null` would declare the list terminal
        // and remove the only route onward for a returning subbie who sends
        // nothing further. The card above owns the post-send route here.
        documentUploadHref={`/upload/${encodeURIComponent(token)}/cis#bank-statements`}
      />

      <Footer />
    </main>
  );
}
