import type { JourneyStation } from "@/lib/journey/stations";
import type { CaseProposals } from "@/lib/live-questions/case-proposals";

/** A proposal from one account does not finish review of the other accounts. */
export function positionWhileProcessing(
  position: JourneyStation,
  proposalKind: CaseProposals["kind"],
): JourneyStation {
  if (
    (position === "questions" || position === "form") &&
    (proposalKind === "awaiting_processing" || proposalKind === "unavailable")
  ) {
    return "ai_review";
  }
  return position;
}
