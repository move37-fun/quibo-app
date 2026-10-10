/**
 * The synthetic cast used in every case-study screenshot.
 *
 * Staging holds real colleague records (real names, real mobile numbers) that must never
 * reach a public portfolio page. Rather than redact them afterwards, we insert a cohort of
 * invented tradespeople with fresh timestamps: the admin tables sort newest first, so at a
 * fixed 1440x900 viewport these are the only rows visible.
 *
 * Every address is at a reserved domain (RFC 2606 `example.com`) and every mobile is in
 * Ofcom's reserved drama range (07700 900xxx), so none of it can reach a real person even
 * if something later tries to send to it.
 */
import { createClient } from "@supabase/supabase-js";
import type { HarnessEnv } from "./env.mts";

/** Tags every row this harness creates, so the cohort can be found and removed again. */
export const COHORT_TAG = "case-study-fixture";

export interface CastMember {
  name: string;
  email: string;
  mobile: string;
  /** Trade slug, which drives both `product` and the `source` page attribution. */
  trade: string;
  /** Minutes before now, so the list has a believable spread rather than one timestamp. */
  agoMinutes: number;
}

/** The hero is first: the one case driven all the way through documents, questions and payment. */
export const CAST: CastMember[] = [
  { name: "Dale Hutchinson", email: "dale.hutchinson@example.com", mobile: "+447700900412", trade: "groundworker", agoMinutes: 14 },
  { name: "Marcus Reid", email: "marcus.reid@example.com", mobile: "+447700900183", trade: "electrician", agoMinutes: 58 },
  { name: "Lee Brennan", email: "lee.brennan@example.com", mobile: "+447700900274", trade: "plumber", agoMinutes: 142 },
  { name: "Craig Whitfield", email: "craig.whitfield@example.com", mobile: "+447700900631", trade: "roofer", agoMinutes: 263 },
  { name: "Shaun Doherty", email: "shaun.doherty@example.com", mobile: "+447700900508", trade: "brickie", agoMinutes: 390 },
  { name: "Ryan Kowalski", email: "ryan.kowalski@example.com", mobile: "+447700900729", trade: "plumber", agoMinutes: 512 },
  { name: "Darren Oakley", email: "darren.oakley@example.com", mobile: "+447700900356", trade: "electrician", agoMinutes: 745 },
  { name: "Jamie Nkemelu", email: "jamie.nkemelu@example.com", mobile: "+447700900947", trade: "groundworker", agoMinutes: 1102 },
];

export const HERO = CAST[0];

export function serviceClient(env: HarnessEnv) {
  return createClient(env.supabaseUrl, env.serviceRoleKey, {
    auth: { persistSession: false },
  });
}

/** Insert (or refresh) the cohort. Idempotent: an existing member is re-dated, not duplicated. */
export async function seedCohort(env: HarnessEnv): Promise<Map<string, string>> {
  const sb = serviceClient(env);
  const ids = new Map<string, string>();
  const now = Date.now();

  for (const member of CAST) {
    const createdAt = new Date(now - member.agoMinutes * 60_000).toISOString();
    const row = {
      name: member.name,
      email: member.email,
      mobile: member.mobile,
      product: member.trade,
      source: `${member.trade}-tax-calculator`,
      consent: true,
      consent_at: createdAt,
      consent_method: "web_form",
      consent_statement_version: "web-2026-09-reviewed",
      tax_year: "2025/26",
      tax_year_source: "assumed",
      tax_region: "rest_of_uk",
      cohort: COHORT_TAG,
      created_at: createdAt,
    };

    const { data: existing } = await sb
      .from("leads")
      .select("id")
      .eq("email", member.email)
      .eq("cohort", COHORT_TAG)
      .maybeSingle();

    if (existing) {
      // Re-date rather than re-insert, so repeated runs keep the cohort at the top
      // of the newest-first tables without growing the table every time.
      const { error } = await sb.from("leads").update(row).eq("id", existing.id);
      if (error) throw new Error(`update ${member.email}: ${error.message}`);
      ids.set(member.email, existing.id);
    } else {
      const { data, error } = await sb.from("leads").insert(row).select("id").single();
      if (error) throw new Error(`insert ${member.email}: ${error.message}`);
      ids.set(member.email, data.id);
    }
  }
  return ids;
}

/** Remove everything the harness created. Scoped to the tag, so nothing else can be hit. */
export async function removeCohort(env: HarnessEnv): Promise<number> {
  const sb = serviceClient(env);
  const { data, error } = await sb
    .from("leads")
    .delete()
    .eq("cohort", COHORT_TAG)
    .select("id");
  if (error) throw new Error(`cleanup: ${error.message}`);
  return data?.length ?? 0;
}
