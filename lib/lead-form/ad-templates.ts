import "server-only";
import { z } from "zod";
import { readEnv } from "@/lib/env";

const templateSchema = z.object({
  fallbackSid: z.string().trim().min(1),
  estimateSid: z.string().trim().min(1).optional(),
});

const configSchema = z
  .object({
    ads: z.record(z.string(), templateSchema),
  })
  .refine((config) => {
    const adIds = Object.keys(config.ads);
    if (adIds.length === 0 || adIds.some((id) => !/^\d+$/.test(id)))
      return false;
    const allSids = adIds.flatMap((id) => {
      const templates = config.ads[id];
      return templates?.estimateSid
        ? [templates.fallbackSid, templates.estimateSid]
        : [templates?.fallbackSid];
    });
    return (
      allSids.every((sid) => sid !== undefined) &&
      new Set(allSids).size === allSids.length
    );
  });

export type AdTemplates = z.infer<typeof templateSchema>;

/** The request identifies an ad; only server configuration may name its templates. */
export function loadAdTemplates(
  formId: string,
  adId?: string,
):
  | { status: "legacy" }
  | { status: "selected"; templates: AdTemplates }
  | {
      status: "error";
      reason: "not_configured" | "form_mismatch" | "missing_ad" | "unknown_ad";
    } {
  const configuredFormId = readEnv("LEAD_FORM_AD_FORM_ID")?.trim();
  if (!configuredFormId)
    return adId
      ? { status: "error", reason: "not_configured" }
      : { status: "legacy" };
  if (configuredFormId !== formId)
    return adId
      ? { status: "error", reason: "form_mismatch" }
      : { status: "legacy" };
  if (!adId) return { status: "error", reason: "missing_ad" };

  const raw = readEnv("LEAD_FORM_AD_TEMPLATES");
  if (!raw) return { status: "error", reason: "not_configured" };
  try {
    const parsed = configSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return { status: "error", reason: "not_configured" };
    const templates = parsed.data.ads[adId];
    return templates
      ? { status: "selected", templates }
      : { status: "error", reason: "unknown_ad" };
  } catch {
    return { status: "error", reason: "not_configured" };
  }
}
