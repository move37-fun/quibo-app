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

/**
 * Meta's own Lead Ads to Google Sheets integration writes PREFIXED ids: an ad arrives
 * as `ag:52552654771940`, a form as `f:1607…`, an adset as `as:…`, a phone as `p:+447…`.
 * The map is keyed on the bare numeric id and the lookup is an exact string match, so
 * an unstripped prefix misses — and misses SILENTLY, because an unknown ad id is a
 * legitimate fallback rather than an error.
 *
 * That is how it failed on production on 9 Nov 2026: three real leads routed to the
 * generic template, one of them from the £49 ad, with no log and no failed row. The
 * 6 Nov QA rows passed only because they were typed by hand with bare numerics.
 *
 * Stripped here rather than at the caller so every door inherits it. ONLY the `ag:`
 * prefix is removed: a campaign id arriving as `c:5255…` must still miss, because it
 * is the wrong id rather than a differently spelled one.
 */
const META_AD_ID_PREFIX = /^ag:/;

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
  const normalizedAdId = adId?.trim().replace(META_AD_ID_PREFIX, "");
  if (!normalizedAdId) return { status: "legacy" };

  const raw = readEnv("LEAD_FORM_AD_TEMPLATES");
  if (!raw) return { status: "error", reason: "not_configured" };
  try {
    const parsed = configSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return { status: "error", reason: "not_configured" };
    const templates = parsed.data.ads[normalizedAdId];
    if (!templates) {
      // The ONLY signal this path produces. The fallback is deliberate and must stay
      // silent to the caller, but an id we were given and could not place is worth a
      // line: without one, a mapper that starts sending a shape we do not recognise
      // degrades every lead to the generic template with nothing at all to show for it.
      console.error("[lead-form] ad id is not in the template map", {
        adId: normalizedAdId,
      });
    }
    return templates ? { status: "selected", templates } : { status: "legacy" };
  } catch {
    return { status: "error", reason: "not_configured" };
  }
}
