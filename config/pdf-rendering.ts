import { readEnv } from "@/lib/env";
import type { RenderingProfileId } from "@/lib/pdf-rendering/profiles";
/** Select only a new preparation; purchased artifacts keep their recorded recipe. */
export function newPreparationProfile(): RenderingProfileId {
  return readEnv("GOTENBERG_PDF_PAGES_ENABLED") === "true"
    ? "gotenberg-v1"
    : "legacy-v1";
}
