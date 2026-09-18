import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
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
  stepPathFor,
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

  const artifacts = progressLeadId
    ? await loadCaseArtefacts(progressLeadId)
    : null;

  // ⛔ THE REDIRECTOR IS THE WHOLE POINT OF THE STEPPED JOURNEY. Every link we
  // have ever sent points at /upload/<token>: the estimate page's onward button,
  // `lib/leads/return-link.ts`'s SMS, and every WhatsApp message to an imported
  // lead. So this page stops being a screen and becomes the one door that knows
  // where a subbie actually is.
  //
  // ⚠️ ONLY WITH ARTEFACTS IN HAND. An expired token has no step to send anyone
  // to, and an unreadable count set must not be guessed at: both fall through to
  // the panel below, which is what they already do today.
  if (TOKEN_JOURNEY_STEPPED && artifacts) {
    const position = positionFromArtifacts(artifacts);
    // ⚠️ `form` NOW HAS A PAGE — Stage 4's /upload/<token>/return — so the
    // fallback below is no longer the ordinary route for a finished subbie. It
    // is still reached, which is why it stays: `stepPathFor` returns null for
    // every station while the stepped journey is OFF, and this whole block only
    // runs when it is on... except for `estimate`, which `positionFromArtifacts`
    // never returns. So in practice the fallback covers the stepped world's
    // remaining null, and the questions step's terminal panel is the honest
    // landing place if one ever appears.
    //
    // ⛔ REACHING `/return` IS NOT EVIDENCE THE FIGURE IS FINISHED. The position
    // moves to `form` on ONE answered question, so that page gates on the figure
    // itself and sends an unfinished case back to `/questions`. Do not add a
    // figure check here as well: two copies would drift.
    const href =
      stepPathFor(position, token, {
        stepped: true,
        formReachable: PAPER_POST_FLOW_ENABLED,
      }) ??
      stepPathFor("questions", token, {
        stepped: true,
        formReachable: PAPER_POST_FLOW_ENABLED,
      });
    if (href) redirect(href);
  }

  // Records that the step was opened, which no artefact can show. A subbie who
  // opens this page and uploads nothing is otherwise indistinguishable from one
  // who never clicked their link, and that gap is the drop-off signal itself.
  //
  // ⛔ REACHED ONLY WHEN THE REDIRECT ABOVE DID NOT FIRE. `redirect()` throws,
  // so once the stepped journey is on this line only runs for a token whose
  // artefacts could not place it anywhere (expired, no lead, unreadable) —
  // never for a subbie who was actually sent onward to /bank, /review or
  // /questions. Recording a cis_documents visit for every arrival regardless of
  // destination would corrupt the very drop-off metric this station-visit call
  // exists to produce, in the direction that looks like success.
  if (progressLeadId) await recordStationVisit(progressLeadId, "cis_documents");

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
  //
  // ⛔ NO `here` OPTION HERE, AND THAT IS NOT AN INCONSISTENCY WITH THE STATION
  // PAGES — DO NOT TIDY IT UP. This rail can only ever render with
  // `TOKEN_JOURNEY_STEPPED` OFF: the redirector above leaves for a real station
  // page whenever the flag is on and we hold artefacts, and `stations` is
  // computed only when we hold artefacts. So a `here` would have zero effect on
  // the stepped journey and 100% of its effect on live production, where there
  // is no one-page-per-station journey for it to be true about. It pinned the
  // current marker to `cis_documents`, which showed a returning subbie who had
  // already sent CIS statements AND bank statements the caption "Send us your
  // CIS statements for the tax year" — the exact untruth this module's own doc
  // comment exists to prevent. The artefacts are the only honest answer in the
  // un-stepped world.
  //
  // `nav.here` below is a DIFFERENT field with a different job: it suppresses
  // the rail's self-link to the page being drawn, which is correct on any page.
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
        cisDocumentsReceived={artifacts?.cisDocumentsReceived ?? false}
        cisSkipped={artifacts?.cisSkipped ?? false}
      />

      <Footer />
    </main>
  );
}
