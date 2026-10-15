import type { CaseProposals } from "@/lib/live-questions/case-proposals";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { positionWhileProcessing } from "./processing-position";
import {
  type JourneyArtifacts,
  type JourneyStation,
  positionFromArtifacts,
  sessionStepPathFor,
  stepPathFor,
} from "./stations";

/** Route names differ; all links use the rail's existing route definitions. */
export function caseStationHref(
  proof: CaseOwnership,
  station: Exclude<JourneyStation, "estimate">,
  revision?: string,
  stepped = true,
): string {
  const path =
    proof.kind === "token"
      ? stepPathFor(station, proof.token, { stepped, formReachable: true })
      : sessionStepPathFor(station, proof.leadId, true);
  if (!path) throw new Error("This station has no destination");
  const [base, anchor] = path.split("#");
  return (
    base +
    (revision
      ? `${base.includes("?") ? "&" : "?"}revision=${encodeURIComponent(revision)}`
      : "") +
    (anchor ? `#${anchor}` : "")
  );
}

/** Both entry points resume from persisted artefacts and current processing. */
export function resumeStation(
  artifacts: JourneyArtifacts,
  proposalKind: CaseProposals["kind"],
): JourneyStation {
  return positionWhileProcessing(
    positionFromArtifacts(artifacts),
    proposalKind,
  );
}

/** Wire-compatible token requests and explicit, server-verified session claims. */
export function caseRequestBody(proof: CaseOwnership) {
  return proof.kind === "token" ? { token: proof.token } : { ownership: proof };
}
