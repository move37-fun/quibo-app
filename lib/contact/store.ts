/**
 * Contact-enquiry persistence.
 *
 * Everything that captures a Contact Us enquiry goes through `ContactStore`. Use
 * `getContactStore()` (server-side) to get the right implementation: a
 * Supabase-backed store when the environment is configured, otherwise the
 * in-memory stub (local dev / tests). Call sites never branch on the
 * implementation. Mirrors lib/leads/store.ts — the contact feature is the same
 * shape as lead capture.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface ContactEnquiry {
  /** Server-verified case reference, absent for general support enquiries. */
  leadId?: string;
  attachments?: readonly ContactAttachment[];
  name: string;
  email: string;
  /** Optional phone number to call back on. */
  phone?: string;
  /** Selected trade label or the customer's Other description. Optional; older rows may hold ids. */
  trade?: string;
  message: string;
  /** Sanitized route template; never a private link or query string. */
  sourcePage?: string | null;
  /** Placement of the form trigger, e.g. footer or step-header. */
  entryPoint?: string | null;
  /** Explicit consent to use the details to reply. */
  consent: boolean;
  /** ISO-8601 timestamp of the moment consent was given (form submission time). */
  consentAt: string;
}

export interface ContactAttachment {
  name: string;
  path: string;
  size: number;
}

/** Result of a capture attempt. */
export interface SaveEnquiryResult {
  ok: boolean;
  id?: string;
  error?: string;
}

export interface ContactStore {
  save(enquiry: ContactEnquiry): Promise<SaveEnquiryResult>;
}

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance —
 * fine for local dev and wiring up the UI; replace before launch.
 */
class MemoryContactStore implements ContactStore {
  private enquiries: (ContactEnquiry & { id: string })[] = [];
  private seq = 0;

  async save(enquiry: ContactEnquiry): Promise<SaveEnquiryResult> {
    if (!enquiry.consent) {
      return { ok: false, error: "Consent is required to capture an enquiry." };
    }
    const id = `enquiry_${++this.seq}`;
    this.enquiries.push({ ...enquiry, id });
    // Visible in dev so we can confirm the flow without a DB.
    // eslint-disable-next-line no-console
    console.info("[contact] saved (stub, not persisted)", { id, ...enquiry });
    return { ok: true, id };
  }

  /** Test/dev helper — not part of the ContactStore interface. */
  all(): readonly (ContactEnquiry & { id: string })[] {
    return this.enquiries;
  }
}

export const memoryContactStore: ContactStore = new MemoryContactStore();

/**
 * Supabase-backed store. Inserts into the `contact_enquiries` table using the
 * service-role client (RLS-bypassing), so it must only run server-side.
 */
export class SupabaseContactStore implements ContactStore {
  constructor(private readonly client: SupabaseClient) {}

  async save(enquiry: ContactEnquiry): Promise<SaveEnquiryResult> {
    if (!enquiry.consent) {
      return { ok: false, error: "Consent is required to capture an enquiry." };
    }

    const row = {
      name: enquiry.name,
      email: enquiry.email,
      phone: enquiry.phone ?? null,
      trade: enquiry.trade ?? null,
      message: enquiry.message,
      consent: enquiry.consent,
      consent_at: enquiry.consentAt,
      // Leave the old contact insert compatible until the additive migration is
      // deployed. Document enquiries fail closed if their manifest cannot save.
      ...(enquiry.leadId ? { lead_id: enquiry.leadId } : {}),
      ...(enquiry.attachments !== undefined
        ? { attachments: enquiry.attachments }
        : {}),
    };
    let { data, error } = await this.client
      .from("contact_enquiries")
      .insert({
        ...row,
        source_page: enquiry.sourcePage ?? null,
        entry_point: enquiry.entryPoint ?? null,
      })
      .select("id")
      .single();

    // Shared development databases can lag the feature branch's additive migration.
    // Only a missing attribution column permits a retry; the failed insert wrote no row.
    if (
      error &&
      ["42703", "PGRST204"].includes(error.code) &&
      /\b(source_page|entry_point)\b/.test(error.message)
    ) {
      console.warn(
        "[contact] attribution schema unavailable; saving message without attribution",
      );
      ({ data, error } = await this.client
        .from("contact_enquiries")
        .insert(row)
        .select("id")
        .single());
    }

    if (error || !data) {
      console.error(
        "[contact] supabase insert failed",
        error?.message ?? "No enquiry returned",
      );
      return {
        ok: false,
        error: "Could not send your message. Please try again.",
      };
    }

    return { ok: true, id: String(data.id) };
  }
}

/**
 * Return the active contact store for the current environment (server-side
 * only). Supabase when configured; the in-memory stub otherwise (so local dev
 * and tests work with no database).
 */
export function getContactStore(): ContactStore {
  const client = getServiceSupabase();
  return client ? new SupabaseContactStore(client) : memoryContactStore;
}
