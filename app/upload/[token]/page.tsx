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
import { resumeStation } from "@/lib/journey/case-navigation";
import { loadJourneyHeader } from "@/lib/journey/header";
import {
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
  stepPathFor,
} from "@/lib/journey/stations";
import { getLeadStore } from "@/lib/leads/store";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { loadOfferHeroVideo } from "@/lib/marketing/offer-hero-video-store";
import { offerVideoSource } from "@/lib/marketing/offer-video";
import { redirectPaidCase } from "@/lib/upload/paid-case";
import { hasPersistedBankStatements } from "@/lib/upload/statement-presence";

// Per-token live state (validity / single-use) — must never be cached.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  // ⚠️ ALL THREE FAMILIES AGAIN SINCE 22 SEP 2026, matching /upload/[token]/documents.
  // The identity questions (UTR, NI number) left this page on 10 Sep 2026 and
  // have not come back; the bank statements left on 14 Sep 2026 and HAVE, along
  // with credit card statements. A CIS-only title is the kind of copy this
  // repo's corrections list exists to catch: it describes a page that stopped
  // existing, and it is the first thing a subbie sees in their browser tab.
  title: "Send us your paperwork | Quibo",
  description:
    "Securely send Quibo your CIS, bank and card statements on your own private link.",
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
  // `findLeadForUnexpiredToken`, which deliberately ignores `identity_claimed`: the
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

  if (progressLeadId)
    await redirectPaidCase(
      progressLeadId,
      `/upload/${encodeURIComponent(token)}/return`,
    );

  const artifacts = progressLeadId
    ? await loadCaseArtefacts(progressLeadId)
    : null;
  // Read for the SAME reasons /upload/[token]/documents reads them, now that this page
  // renders the same consolidated card: the tax year labels the coverage strip,
  // and persisted bank statements are what let the card's send button open for a
  // returning subbie who has already sent them and only wants to add a CIS one.
  const taxYear = progressLeadId
    ? await getLeadStore().taxYearFor(progressLeadId)
    : null;
  const bankStatementsReceived = progressLeadId
    ? await hasPersistedBankStatements(getBankStatementStore(), progressLeadId)
    : false;
  // Null without a lead (an expired token), which is the one case where there is
  // nobody to greet and no figure to quote.
  const header = progressLeadId
    ? await loadJourneyHeader(progressLeadId)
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
  if (TOKEN_JOURNEY_STEPPED && artifacts && progressLeadId) {
    const artifactPosition = positionFromArtifacts(artifacts);
    const position =
      artifactPosition === "questions" || artifactPosition === "form"
        ? resumeStation(
            artifacts,
            (
              await loadCaseProposals(progressLeadId).catch(() => ({
                kind: "unavailable" as const,
              }))
            ).kind,
          )
        : artifactPosition;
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
  // /questions. Recording a Documents visit for every arrival regardless of
  // destination would corrupt the very drop-off metric this station-visit call
  // exists to produce, in the direction that looks like success.
  if (progressLeadId) await recordStationVisit(progressLeadId, "documents");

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
  // current marker to Documents, which showed a returning subbie who had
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
        furthestPosition("documents", positionFromArtifacts(artifacts)),
        {
          formReachable: PAPER_POST_FLOW_ENABLED,
          stepped: TOKEN_JOURNEY_STEPPED,
          nav: { kind: "token", token, here: "documents" },
        },
      )
    : null;

  const marketingOffer = progressLeadId
    ? await getLeadStore().marketingOfferFor(progressLeadId)
    : null;
  const offerVideo =
    marketingOffer === "when_ready_99"
      ? offerVideoSource(
          "when_ready_99",
          (await loadOfferHeroVideo("when_ready_99")).url,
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

      {/* ⚠️ THE CONSOLIDATED CARD, IN BOTH WORLDS SINCE 22 SEP 2026. This page
          used to render a CIS-only form and point onward to a separate
          /upload/[token]/bank page, so production's Documents station was two
          pages while staging's was one, and a subbie could not hand over all
          three file families in a single go. `CisStepBody` now has one layout;
          what the flag still decides is only where this page points afterwards,
          and that is computed here, where the flag actually is.

          The upload manager keeps AI review visible on this page. The onward
          Questions link is enabled only after required uploads and review finish. */}
      <CisStepBody
        offerVideo={offerVideo}
        caseId={progressLeadId}
        token={token}
        status={result.status}
        stations={stations}
        header={header}
        statementBatchReceived={bankStatementsReceived}
        initiallyEmpty={
          !!artifacts &&
          artifacts.statementBatchCount === 0 &&
          !artifacts.cisDocumentsReceived
        }
        taxYear={taxYear}
        // ⛔ THROUGH `stepPathFor`, NEVER A HAND-BUILT PATH: one definition of
        // where each station lives. With the flag off this is the questions
        // step, which is the same destination /upload/[token]/bank handed to
        // this list before it folded into this page, so the un-stepped journey
        // still ends where it always did. With the flag on it is omitted, which
        // leaves the list's own default anchor rather than declaring it
        // terminal — see `ParseProgressNext` for why the two differ.
        nextHref={
          TOKEN_JOURNEY_STEPPED
            ? undefined
            : stepPathFor("questions", token, {
                stepped: TOKEN_JOURNEY_STEPPED,
                formReachable: PAPER_POST_FLOW_ENABLED,
              })
        }
        documentUploadHref={`/upload/${encodeURIComponent(token)}#bank-statements`}
      />

      <Footer ownership={{ kind: "token", token }} />
    </main>
  );
}
