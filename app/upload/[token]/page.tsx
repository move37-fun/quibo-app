import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { CisStepBody } from "@/components/upload/CisStepBody";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { recordStationVisit } from "@/lib/events/station-visit";
import {
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
} from "@/lib/journey/stations";

// Per-token live state (validity / single-use) — must never be cached.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Upload your CIS documents | Quibo",
  // CIS statements only. The identity questions (UTR, NI number) left this page
  // on 10 Sep 2026 and the bank statements left it on 14 Sep 2026, so the old
  // wording described a page that no longer exists.
  description:
    "Securely send Quibo your CIS statements on your own private link.",
  // No public/shared link should be indexed.
  robots: { index: false, follow: false },
};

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
  // subbie most in need of this rail is the one who has ALREADY submitted, and
  // resolveToken reports them as `used`.
  //
  // Null at any step means no rail, never a default one. An unreadable count
  // set would render as "we're waiting for your documents", which to someone who
  // uploaded last week reads as though we lost them.
  const progressLeadId =
    result.status === "expired"
      ? null
      : await getCisDocumentStore().findLeadForUnexpiredToken(token);

  // Records that the step was opened, which no artefact can show. A subbie who
  // opens this page and uploads nothing is otherwise indistinguishable from one
  // who never clicked their link, and that gap is the drop-off signal itself.
  if (progressLeadId) await recordStationVisit(progressLeadId, "cis_documents");

  const artifacts = progressLeadId
    ? await loadCaseArtefacts(progressLeadId)
    : null;
  // `unreadable` when a lead exists but the counts failed, so the rail draws
  // nothing rather than claiming we are still waiting for documents.
  const knowledge = progressLeadId
    ? artifacts
      ? ({ kind: "known", artifacts } as const)
      : ({ kind: "unreadable" } as const)
    : ({ kind: "no_lead" } as const);
  // THE PAGE PARTICIPATES, exactly as the calculator's rail already does, so
  // standing on the CIS step lights that station even before anything arrives.
  // `furthestPosition` takes the later of the two, so the rail still never
  // walks backwards for a subbie whose artefacts are already ahead.
  const stations = artifacts
    ? journeyStationsFrom(
        knowledge,
        furthestPosition("cis_documents", positionFromArtifacts(artifacts)),
        {
          formReachable: PAPER_POST_FLOW_ENABLED,
          stepped: TOKEN_JOURNEY_STEPPED,
          nav: { kind: "token", token, here: "cis_documents" },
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
        stepped={TOKEN_JOURNEY_STEPPED}
      />

      <Footer />
    </main>
  );
}
