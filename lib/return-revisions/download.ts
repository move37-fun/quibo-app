import "server-only";
import { onlineFilingPdf } from "@/lib/filing/online-filing-pdf";
import type {
  PreparedArtifact,
  PreparedArtifactStore,
} from "@/lib/filing/prepared-artifact-store";
import { getPreparedArtifactStore } from "@/lib/filing/prepared-artifact-store";
import {
  getRenderingProfileStore,
  type RenderingProfileStore,
} from "@/lib/pdf-rendering/profile-store";
import { profileFromLookup } from "@/lib/pdf-rendering/profiles";
import { revisionArtifactDigest } from "./candidate";
import type { OwnedRevisionCase } from "./ownership";
import type { PublishDependencies } from "./service";
import { publicationDependencies } from "./service";
import type { RevisionFailure } from "./types";
export interface DownloadDependencies
  extends Pick<PublishDependencies, "store" | "purchase" | "stage"> {
  artifacts: PreparedArtifactStore;
  profiles: RenderingProfileStore;
}
export async function downloadRevision(
  owner: OwnedRevisionCase,
  id: string,
  deps: DownloadDependencies = downloadDependencies(),
): Promise<PreparedArtifact | RevisionFailure> {
  const revision = await deps.store.getRevision(id, owner.leadId);
  if (revision === "unavailable") return { kind: "error", code: "unavailable" };
  if (!revision || revision.leadId !== owner.leadId)
    return { kind: "error", code: "not_found" };
  if (revision.status !== "published")
    return { kind: "error", code: "revision_required" };
  const purchase = await deps.purchase(owner.leadId, owner.taxYear);
  if ("kind" in purchase) return purchase;
  if (
    purchase.id !== revision.purchaseId ||
    purchase.leadId !== owner.leadId ||
    purchase.taxYear !== revision.snapshot.taxYear
  )
    return { kind: "error", code: "not_found" };
  const context = {
    version: revision.version,
    filingStatus: revision.filingStatus,
  };
  const digest = await revisionArtifactDigest(revision.digest, context);
  // Delivery guidance may change without rewriting the purchased evidence.
  const deliver = async (artifact: PreparedArtifact) => ({
    ...artifact,
    bytes: await onlineFilingPdf(
      artifact.bytes,
      revision.snapshot.taxYear,
      context,
    ),
  });
  try {
    const existing = await deps.artifacts.readyById(
      revision.artifactId,
      owner.leadId,
      digest,
    );
    if (existing) return await deliver(existing);
    const profile = profileFromLookup(
      await deps.profiles.lookup(revision.artifactId, owner.leadId, digest),
    );
    const replacement = await deps.artifacts.latestReady(
      owner.leadId,
      digest,
      revision.artifactId,
      profile,
    );
    if (replacement) return await deliver(replacement);
    const artifact = await deps.stage(
      {
        snapshot: revision.snapshot,
        digest: revision.digest,
        sourceVersion: revision.sourceVersion,
        flags: [],
      },
      context,
      digest,
      owner.leadId,
      { originalArtifactId: revision.artifactId, profile },
    );
    if (
      !artifact ||
      !(await deps.artifacts.markReady(artifact, owner.leadId, digest))
    )
      return { kind: "error", code: "pdf_unavailable" };
    const ready = await deps.artifacts.readyById(
      artifact,
      owner.leadId,
      digest,
      profile,
    );
    return ready
      ? await deliver(ready)
      : { kind: "error", code: "pdf_unavailable" };
  } catch {
    return { kind: "error", code: "pdf_unavailable" };
  }
}

export function downloadDependencies(request?: Request): DownloadDependencies {
  const { store, purchase, stage } = publicationDependencies(request);
  return {
    store,
    purchase,
    stage,
    artifacts: getPreparedArtifactStore(),
    profiles: getRenderingProfileStore(),
  };
}
