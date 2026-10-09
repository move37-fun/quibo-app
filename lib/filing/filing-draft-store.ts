/** A short-lived, case-scoped copy of the filing details entered before payment. */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FILING_DRAFT_RETENTION_DAYS } from "@/config/retention";
import { getServiceSupabase } from "@/lib/supabase/server";
import {
  type FilingDraftValues,
  parseFilingDraftValues,
} from "./filing-draft-values";

const RETENTION_MS = FILING_DRAFT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const expiry = () => new Date(Date.now() + RETENTION_MS).toISOString();

export type FilingDraft = {
  values: FilingDraftValues;
  reviewDigest: string | null;
};

export interface FilingDraftStore {
  load(leadId: string): Promise<FilingDraft | null | "unavailable">;
  save(leadId: string, values: FilingDraftValues): Promise<boolean>;
  markReviewed(
    leadId: string,
    values: FilingDraftValues,
    figureDigest: string,
  ): Promise<boolean>;
  cleanupExpired(): Promise<number>;
}

export class SupabaseFilingDraftStore implements FilingDraftStore {
  constructor(private readonly client: SupabaseClient) {}

  async load(leadId: string): Promise<FilingDraft | null | "unavailable"> {
    const { data, error } = await this.client
      .from("filing_drafts")
      .select("values, review_digest")
      .eq("lead_id", leadId)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (error) {
      console.error("[filing] draft read failed", error.message);
      return "unavailable";
    }
    if (!data) return null;
    const values = parseFilingDraftValues(data.values);
    return values
      ? { values, reviewDigest: data.review_digest }
      : "unavailable";
  }

  async save(leadId: string, values: FilingDraftValues): Promise<boolean> {
    return this.write(leadId, values, null);
  }

  async markReviewed(
    leadId: string,
    values: FilingDraftValues,
    figureDigest: string,
  ): Promise<boolean> {
    if (!/^[0-9a-f]{64}$/.test(figureDigest)) return false;
    return this.write(leadId, values, figureDigest);
  }

  private async write(
    leadId: string,
    values: FilingDraftValues,
    reviewDigest: string | null,
  ): Promise<boolean> {
    const safeValues = parseFilingDraftValues(values);
    if (!safeValues) return false;
    const { error } = await this.client.from("filing_drafts").upsert(
      {
        lead_id: leadId,
        values: safeValues,
        review_digest: reviewDigest,
        updated_at: new Date().toISOString(),
        expires_at: expiry(),
      },
      { onConflict: "lead_id" },
    );
    if (error) console.error("[filing] draft save failed", error.message);
    return !error;
  }

  async cleanupExpired(): Promise<number> {
    const { data, error } = await this.client
      .from("filing_drafts")
      .delete()
      .lte("expires_at", new Date().toISOString())
      .select("lead_id");
    if (error) {
      console.error("[filing] draft cleanup failed", error.message);
      return 0;
    }
    return data?.length ?? 0;
  }
}

export function getFilingDraftStore(): FilingDraftStore {
  const client = getServiceSupabase();
  if (!client)
    return {
      load: async () => "unavailable",
      save: async () => false,
      markReviewed: async () => false,
      cleanupExpired: async () => 0,
    };
  return new SupabaseFilingDraftStore(client);
}
