/** Stable recipes are purchase identities, independent of the current preparation flag. */
export type RenderingProfileId = "legacy-v1" | "gotenberg-v1";
export type RenderingBinding = {
  artifactId: string;
  leadId: string;
  figureDigest: string;
  profile: RenderingProfileId;
};
export type ProfileLookup =
  | { kind: "bound"; binding: RenderingBinding }
  | { kind: "legacy"; reason: "absent" | "previous_schema" }
  | { kind: "unavailable" };
export type RenderFailureCode =
  | "not_configured"
  | "invalid_request"
  | "startup_timeout"
  | "conversion_failed"
  | "deadline"
  | "oversized"
  | "profile_mismatch"
  | "invalid_pdf"
  | "profile_unavailable";
/** Errors deliberately contain no provider bodies, financial figures or customer URLs. */
export class RenderFailure extends Error {
  constructor(readonly code: RenderFailureCode) {
    super(`PDF preparation failed: ${code}`);
    this.name = "RenderFailure";
  }
}
/** An outage is never evidence that a historical pack used the legacy recipe. */
export function profileFromLookup(lookup: ProfileLookup): RenderingProfileId {
  if (lookup.kind === "unavailable")
    throw new RenderFailure("profile_unavailable");
  return lookup.kind === "bound" ? lookup.binding.profile : "legacy-v1";
}
