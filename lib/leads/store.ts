/**
 * Lead persistence — interface + in-memory stub.
 *
 * NO real database is wired yet (per scope). Everything that captures a lead
 * goes through `LeadStore`. Swap `memoryLeadStore` for a real implementation
 * (D1, Supabase, an HTTP endpoint, …) without touching call sites.
 */

export interface Lead {
  /** Trade product the lead came from, e.g. "plumber". */
  product: string;
  /** Where the lead originated — the calculator slug / page. */
  source: string;
  name: string;
  mobile: string;
  email: string;
  /** Explicit consent to be contacted. */
  consent: boolean;
  /** Captured from `?ref=` on the URL, if present. */
  ref?: string;
}

/** Result of a capture attempt. */
export interface SaveLeadResult {
  ok: boolean;
  id?: string;
  error?: string;
}

export interface LeadStore {
  save(lead: Lead): Promise<SaveLeadResult>;
}

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance —
 * fine for local dev and wiring up the UI; replace before launch.
 */
class MemoryLeadStore implements LeadStore {
  private leads: (Lead & { id: string })[] = [];
  private seq = 0;

  async save(lead: Lead): Promise<SaveLeadResult> {
    if (!lead.consent) {
      return { ok: false, error: "Consent is required to capture a lead." };
    }
    const id = `lead_${++this.seq}`;
    this.leads.push({ ...lead, id });
    // Visible in dev so we can confirm the flow without a DB.
    // eslint-disable-next-line no-console
    console.info("[leads] saved (stub, not persisted)", { id, ...lead });
    return { ok: true, id };
  }

  /** Test/dev helper — not part of the LeadStore interface. */
  all(): readonly (Lead & { id: string })[] {
    return this.leads;
  }
}

export const memoryLeadStore: LeadStore = new MemoryLeadStore();
