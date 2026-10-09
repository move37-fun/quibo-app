import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { UploadLink } from "./types";

export interface UploadLinkStore {
  mint(leadId: string): Promise<UploadLink>;
  resolve(token: string): Promise<UploadLink | null>;
  revokeForLead(leadId: string): Promise<number>;
}
const columns =
  "id,lead_id,upload_token,token_expires_at,created_at,revoked_at,identity_claimed,consent_at,statements_received_at,cis_skipped_at";
function link(row: Record<string, unknown>): UploadLink {
  const nullable = (key: string) =>
    row[key] == null ? null : String(row[key]);
  return {
    id: String(row.id),
    leadId: nullable("lead_id"),
    uploadToken: String(row.upload_token),
    tokenExpiresAt: String(row.token_expires_at),
    createdAt: String(row.created_at),
    revokedAt: nullable("revoked_at"),
    identityClaimed: row.identity_claimed === true,
    consentAt: nullable("consent_at"),
    statementsReceivedAt: nullable("statements_received_at"),
    cisSkippedAt: nullable("cis_skipped_at"),
  };
}
function freshLink(leadId: string): UploadLink {
  if (!leadId.trim()) throw new Error("A lead id is required");
  return {
    id: crypto.randomUUID(),
    leadId,
    uploadToken: crypto.randomUUID(),
    tokenExpiresAt: new Date(
      Date.now() + UPLOAD_TOKEN_TTL_HOURS * 3600000,
    ).toISOString(),
    createdAt: new Date().toISOString(),
    revokedAt: null,
    identityClaimed: false,
    consentAt: null,
    statementsReceivedAt: null,
    cisSkippedAt: null,
  };
}
function active(link: UploadLink) {
  // Identity consumption does not consume the repeatable document-upload capability.
  return !link.revokedAt && Date.parse(link.tokenExpiresAt) > Date.now();
}

/** Canonical in-memory credential lifecycle; never logs tokens. */
export class MemoryUploadLinkStore implements UploadLinkStore {
  private links: UploadLink[];
  constructor(links: readonly UploadLink[] = []) {
    this.links = links.map((entry) => ({ ...entry }));
  }
  async mint(leadId: string) {
    const entry = freshLink(leadId);
    this.links.push(entry);
    return { ...entry };
  }
  async resolve(token: string) {
    const entry = this.links.find(
      (entry) => entry.uploadToken === token && active(entry),
    );
    return entry ? { ...entry } : null;
  }
  async revokeForLead(leadId: string) {
    let count = 0;
    for (const entry of this.links)
      if (entry.leadId === leadId && !entry.revokedAt) {
        entry.revokedAt = new Date().toISOString();
        count++;
      }
    return count;
  }
}

/** Reads only operational credential fields; identity ciphertext stays in the database. */
export class SupabaseUploadLinkStore implements UploadLinkStore {
  constructor(private readonly client: SupabaseClient) {}
  async mint(leadId: string) {
    const entry = freshLink(leadId);
    const { data, error } = await this.client
      .from("upload_links")
      .insert({
        id: entry.id,
        lead_id: leadId,
        upload_token: entry.uploadToken,
        token_expires_at: entry.tokenExpiresAt,
      })
      .select(columns)
      .single();
    if (error || !data) throw new Error("Could not create upload link");
    return link(data);
  }
  async resolve(token: string) {
    try {
      const { data, error } = await this.client
        .from("upload_links")
        .select(columns)
        .eq("upload_token", token)
        .maybeSingle();
      if (error) throw new Error("Could not read upload links");
      const entry = data ? link(data) : null;
      return entry && active(entry) ? entry : null;
    } catch {
      throw new Error("Could not read upload links");
    }
  }
  async revokeForLead(leadId: string) {
    const { data, error } = await this.client
      .from("upload_links")
      .update({ revoked_at: new Date().toISOString() })
      .eq("lead_id", leadId)
      .is("revoked_at", null)
      .select("id");
    if (error) throw new Error("Could not revoke upload links");
    return data?.length ?? 0;
  }
}
const memory = new MemoryUploadLinkStore();
export function getUploadLinkStore(): UploadLinkStore {
  const client = getServiceSupabase();
  return client ? new SupabaseUploadLinkStore(client) : memory;
}
