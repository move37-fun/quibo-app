import "server-only";
import { z } from "zod";
import { readEnv } from "@/lib/env";
import { isMarketingOffer } from "@/lib/marketing/offer-video";

// An ad can supply only a refund template; no-figure outcomes use the shared default.
const templateSchema = z
  .object({
    fallbackSid: z.string().trim().min(1).optional(),
    estimateSid: z.string().trim().min(1).optional(),
    offer: z.enum(["upfront_49", "guided_149"]).optional(),
    marketingOffer: z
      .custom<"upfront_49" | "when_ready_99" | "guided_149">(isMarketingOffer)
      .optional(),
  })
  .refine((templates) =>
    Boolean(templates.fallbackSid || templates.estimateSid),
  );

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
      return [templates?.fallbackSid, templates?.estimateSid].filter(
        (sid): sid is string => Boolean(sid),
      );
    });
    return new Set(allSids).size === allSids.length;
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
      reason: "not_configured";
    } {
  const configuredFormId = readEnv("LEAD_FORM_AD_FORM_ID")?.trim();
  if (!configuredFormId || configuredFormId !== formId)
    return { status: "legacy" };
  const normalizedAdId = adId?.trim();
  if (!normalizedAdId) return { status: "legacy" };

  const raw = readEnv("LEAD_FORM_AD_TEMPLATES");
  if (!raw) return { status: "error", reason: "not_configured" };
  try {
    const parsed = configSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return { status: "error", reason: "not_configured" };
    const templates = parsed.data.ads[normalizedAdId];
    return templates ? { status: "selected", templates } : { status: "legacy" };
  } catch {
    return { status: "error", reason: "not_configured" };
  }
}
