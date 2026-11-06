import "server-only";
import { readEnv } from "@/lib/env";
import { AD_OFFER, type PaidAdOffer } from "@/lib/marketing/ad-offer";
import { getServiceSupabase } from "@/lib/supabase/server";

export type AdCheckoutOrigin = "facebook" | "google";

interface AdCheckoutEntry {
  id: string;
  origin: AdCheckoutOrigin;
  offer: PaidAdOffer;
  leadId: string | null;
  tokenHash: string | null;
  consentVersion: string | null;
  consentAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  completedLeadId: string | null;
}

const LINK_DAYS = 90;

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

async function tokenHash(token: string): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
  );
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function isCurrent(entry: AdCheckoutEntry): boolean {
  return (
    !entry.revokedAt &&
    !!entry.expiresAt &&
    Date.parse(entry.expiresAt) > Date.now()
  );
}

class MemoryAdPaymentLinkStore {
  private rows = new Map<string, AdCheckoutEntry>();

  clear(): void {
    this.rows.clear();
  }

  inspect(): AdCheckoutEntry[] {
    return Array.from(this.rows.values());
  }

  async createFacebook(
    leadId: string,
    offer: PaidAdOffer,
    hash: string,
  ): Promise<boolean> {
    if (
      Array.from(this.rows.values()).some(
        (row) =>
          row.origin === "facebook" &&
          row.leadId === leadId &&
          row.offer === offer,
      )
    )
      return false;
    const id = crypto.randomUUID();
    this.rows.set(id, {
      id,
      origin: "facebook",
      offer,
      leadId,
      tokenHash: hash,
      consentVersion: null,
      consentAt: null,
      expiresAt: new Date(
        Date.now() + LINK_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString(),
      revokedAt: null,
      completedLeadId: null,
    });
    return true;
  }

  async resolve(hash: string): Promise<AdCheckoutEntry | null> {
    return (
      Array.from(this.rows.values()).find(
        (row) => row.tokenHash === hash && isCurrent(row),
      ) ?? null
    );
  }

  async revoke(token: string): Promise<void> {
    const hash = await tokenHash(token);
    const row = Array.from(this.rows.values()).find(
      (candidate) => candidate.tokenHash === hash,
    );
    if (row) row.revokedAt = new Date().toISOString();
  }

  async createGoogle(
    offer: PaidAdOffer,
    consent: { version: string; acceptedAt: string },
  ): Promise<string> {
    const id = crypto.randomUUID();
    this.rows.set(id, {
      id,
      origin: "google",
      offer,
      leadId: null,
      tokenHash: null,
      consentVersion: consent.version,
      consentAt: consent.acceptedAt,
      expiresAt: null,
      revokedAt: null,
      completedLeadId: null,
    });
    return id;
  }

  async get(id: string): Promise<AdCheckoutEntry | null> {
    return this.rows.get(id) ?? null;
  }

  async complete(
    id: string,
    leadId: string,
    sessionId: string,
    intentId: string,
  ): Promise<boolean> {
    const row = this.rows.get(id);
    if (!row || (row.completedLeadId && row.completedLeadId !== leadId))
      return false;
    row.completedLeadId = leadId;
    void sessionId;
    void intentId;
    return true;
  }
}

export const memoryAdPaymentLinkStore = new MemoryAdPaymentLinkStore();

/** A Facebook payment token does not satisfy any existing upload-token resolver. */
export async function createAdPaymentLink(
  leadId: string,
  offer: PaidAdOffer,
): Promise<{ token: string; url: string } | null> {
  const baseUrl = readEnv("BASE_URL")?.replace(/\/+$/, "");
  if (!baseUrl || !/^https?:\/\//.test(baseUrl)) return null;
  const token = newToken();
  const hash = await tokenHash(token);
  const db = getServiceSupabase();
  if (db) {
    const { error } = await db.from("ad_checkout_entries").insert({
      origin: "facebook",
      offer,
      lead_id: leadId,
      token_hash: hash,
      expires_at: new Date(
        Date.now() + LINK_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString(),
    });
    if (error) return null;
  } else if (
    !(await memoryAdPaymentLinkStore.createFacebook(leadId, offer, hash))
  ) {
    return null;
  }
  return { token, url: `${baseUrl}${AD_OFFER[offer].path}/${token}` };
}

export async function resolveAdPaymentLink(
  token: string,
): Promise<{ id: string; leadId: string; offer: PaidAdOffer } | null> {
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
  const hash = await tokenHash(token);
  const db = getServiceSupabase();
  let row: AdCheckoutEntry | null;
  if (db) {
    const { data, error } = await db
      .from("ad_checkout_entries")
      .select(
        "id, origin, offer, lead_id, token_hash, consent_version, consent_at, expires_at, revoked_at, completed_lead_id",
      )
      .eq("token_hash", hash)
      .maybeSingle();
    if (error) throw new Error("Payment link lookup unavailable");
    row = data
      ? {
          id: data.id,
          origin: data.origin,
          offer: data.offer,
          leadId: data.lead_id,
          tokenHash: data.token_hash,
          consentVersion: data.consent_version,
          consentAt: data.consent_at,
          expiresAt: data.expires_at,
          revokedAt: data.revoked_at,
          completedLeadId: data.completed_lead_id,
        }
      : null;
  } else {
    row = await memoryAdPaymentLinkStore.resolve(hash);
  }
  if (
    row?.origin !== "facebook" ||
    !row.leadId ||
    row.completedLeadId ||
    !isCurrent(row) ||
    (row.offer !== "upfront_49" && row.offer !== "guided_149")
  )
    return null;
  return { id: row.id, leadId: row.leadId, offer: row.offer };
}

export async function createPendingGoogleCheckout(
  offer: PaidAdOffer,
  consent: { version: string; acceptedAt: string },
): Promise<{ id: string } | null> {
  const db = getServiceSupabase();
  if (db) {
    const { data, error } = await db
      .from("ad_checkout_entries")
      .insert({
        origin: "google",
        offer,
        consent_version: consent.version,
        consent_at: consent.acceptedAt,
      })
      .select("id")
      .single();
    return error || !data ? null : { id: data.id };
  }
  return { id: await memoryAdPaymentLinkStore.createGoogle(offer, consent) };
}

export async function getAdCheckoutEntry(
  id: string,
): Promise<AdCheckoutEntry | null> {
  const db = getServiceSupabase();
  if (!db) return memoryAdPaymentLinkStore.get(id);
  const { data, error } = await db
    .from("ad_checkout_entries")
    .select(
      "id, origin, offer, lead_id, token_hash, consent_version, consent_at, expires_at, revoked_at, completed_lead_id",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("Ad checkout lookup unavailable");
  if (!data) return null;
  return {
    id: data.id,
    origin: data.origin,
    offer: data.offer,
    leadId: data.lead_id,
    tokenHash: data.token_hash,
    consentVersion: data.consent_version,
    consentAt: data.consent_at,
    expiresAt: data.expires_at,
    revokedAt: data.revoked_at,
    completedLeadId: data.completed_lead_id,
  };
}

export async function markAdCheckoutComplete(input: {
  entryId: string;
  leadId: string;
  sessionId: string;
  paymentIntentId: string;
}): Promise<boolean> {
  const db = getServiceSupabase();
  if (!db)
    return memoryAdPaymentLinkStore.complete(
      input.entryId,
      input.leadId,
      input.sessionId,
      input.paymentIntentId,
    );
  const { data, error } = await db
    .from("ad_checkout_entries")
    .update({
      completed_lead_id: input.leadId,
      stripe_session_id: input.sessionId,
      stripe_payment_intent_id: input.paymentIntentId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.entryId)
    .or(`completed_lead_id.is.null,completed_lead_id.eq.${input.leadId}`)
    .select("id")
    .maybeSingle();
  if (error) throw new Error("Ad checkout completion unavailable");
  return !!data;
}
