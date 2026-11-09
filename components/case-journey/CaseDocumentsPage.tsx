import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { CisStepBody } from "@/components/upload/CisStepBody";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { recordStationVisit } from "@/lib/events/station-visit";
import { caseStationHref } from "@/lib/journey/case-navigation";
import { loadJourneyHeader } from "@/lib/journey/header";
import {
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
} from "@/lib/journey/stations";
import { getLeadStore } from "@/lib/leads/store";
import { loadOfferHeroVideo } from "@/lib/marketing/offer-hero-video-store";
import { offerVideoSource } from "@/lib/marketing/offer-video";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { redirectPaidCase } from "@/lib/upload/paid-case";

/** One Documents station: upload, AI progress and file corrections for either proof. */
export async function CaseDocumentsPage({
  leadId,
  ownership,
  expired = false,
}: {
  leadId: string | null;
  ownership: CaseOwnership;
  expired?: boolean;
}) {
  if (leadId)
    await redirectPaidCase(leadId, caseStationHref(ownership, "form"));
  const [artifacts, taxYear, header, authorization] = leadId
    ? await Promise.all([
        loadCaseArtefacts(leadId),
        getLeadStore().taxYearFor(leadId),
        loadJourneyHeader(leadId),
        getAuthorizationStore().latestForLead(leadId),
      ])
    : [null, null, null, null];
  if (leadId) await recordStationVisit(leadId, "documents");
  const marketingOffer =
    leadId && ownership.kind === "token" && !expired
      ? await getLeadStore().marketingOfferFor(leadId)
      : null;
  const offerVideo =
    marketingOffer === "when_ready_99"
      ? offerVideoSource(
          "when_ready_99",
          (await loadOfferHeroVideo("when_ready_99")).url,
        )
      : null;
  const stations = artifacts
    ? journeyStationsFrom(
        { kind: "known", artifacts },
        furthestPosition("documents", positionFromArtifacts(artifacts)),
        {
          formReachable: PAPER_POST_FLOW_ENABLED,
          stepped: true,
          here: "documents",
          nav: { ...ownership, here: "documents" },
        },
      )
    : null;
  return (
    <main className="relative min-h-dvh overflow-x-clip">
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />
      <Navbar />
      <CisStepBody
        offerVideo={offerVideo}
        caseId={leadId}
        ownership={ownership}
        status={expired ? "expired" : "valid"}
        stations={stations}
        header={header}
        taxYear={taxYear}
        initiallyEmpty={
          !!artifacts &&
          artifacts.statementBatchCount === 0 &&
          !artifacts.cisDocumentsReceived
        }
        editable={!authorization}
        nextHref={caseStationHref(ownership, "questions")}
        documentUploadHref={`${caseStationHref(ownership, "documents")}#bank-statements`}
      />
      {ownership.kind === "token" ? <Footer ownership={ownership} /> : null}
    </main>
  );
}
