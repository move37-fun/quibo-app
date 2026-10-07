import "server-only";
import { z } from "zod";
import { readEnv } from "@/lib/env";
import type { ConsentProvenance } from "@/lib/leads/consent-provenance";

const formSchema = z
  .object({
    statement: z
      .string()
      .refine((value) => value.trim().length > 0)
      .nullable(),
    statementSource: z.enum([
      "meta_form_definition",
      "operator_attestation",
      "not_captured",
    ]),
    whatsappNamedInConsent: z.boolean().nullable(),
    privacyNoticeUrl: z.string().url().nullable().optional(),
    formName: z.string().nullable().optional(),
    campaignId: z.string().nullable().optional(),
    campaignName: z.string().nullable().optional(),
  })
  .refine((form) =>
    form.statementSource === "not_captured"
      ? form.statement === null
      : form.statement !== null,
  )
  .refine(
    (form) => form.whatsappNamedInConsent !== true || form.statement !== null,
  );
const configSchema = z.object({
  version: z.string().trim().min(1),
  forms: z.record(z.string(), formSchema),
});

/** Read trusted configuration at request time. Payloads cannot grant permission. */
export function loadFormConsent(formId: string): ConsentProvenance | null {
  const raw = readEnv("LEAD_FORM_CONSENT_CONFIG");
  if (!raw) return null;
  try {
    const parsed = configSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || !Object.hasOwn(parsed.data.forms, formId))
      return null;
    const form = parsed.data.forms[formId];
    return {
      statement: form.statement,
      statementSource: form.statementSource,
      whatsappNamedInConsent: form.whatsappNamedInConsent,
      privacyNoticeUrl: form.privacyNoticeUrl ?? null,
      formId,
      formName: form.formName ?? null,
      campaignId: form.campaignId ?? null,
      campaignName: form.campaignName ?? null,
      channel: "meta_lead_ads",
      configVersion: parsed.data.version,
    };
  } catch {
    return null;
  }
}
