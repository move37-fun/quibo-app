import "server-only";
import { newPreparationProfile } from "@/config/pdf-rendering";
import { getPreparedArtifactStore } from "@/lib/filing/prepared-artifact-store";
import type { RenderingProfileId } from "@/lib/pdf-rendering/profiles";
import { renderPreparedPack } from "@/lib/pdf-rendering/render-pack";
import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";
import type { RevisionPdfContext } from "./filing-guidance";
export async function stageRevisionPdf(
  leadId: string,
  snapshot: AuthorizedFigures,
  revision: RevisionPdfContext,
  digest: string,
  request: Request = new Request(
    "https://quibo.co.uk/api/return-revisions/publish",
  ),
  recovery?: { originalArtifactId: string; profile: RenderingProfileId },
): Promise<string | null> {
  const profile = recovery?.profile ?? newPreparationProfile();
  const bytes = await renderPreparedPack({
    snapshot,
    revision,
    request,
    profile,
  });
  return getPreparedArtifactStore().stage({
    leadId,
    figureDigest: digest,
    bytes,
    renderingProfile: profile,
    ...(recovery ? { replacesArtifactId: recovery.originalArtifactId } : {}),
  });
}
