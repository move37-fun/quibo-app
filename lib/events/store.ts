/**
 * Event persistence.
 *
 * Mirrors lib/leads/store.ts. Every analytics event the app records is written through
 * an `EventStore`. Use `getEventStore()` (server-side) to get the right implementation:
 * a Supabase-backed store when the environment is configured, otherwise an in-memory
 * stub (local dev / tests). Call sites never branch on the implementation.
 *
 * Like leads, the `events` table is server-only (RLS on, no policies; written via the
 * service-role key), so this runs on the server — the browser POSTs to /api/events.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface AppEvent {
  /** Event type, e.g. "calc_done" | "lead_captured". */
  type: string;
  /**
   * Either the anonymous browser session id (cookie qb_sid), or the server
   * sentinel `"server:station-visit"` (lib/events/station-visit.ts) for a
   * journey-progress row recorded with no browser session at all. Never join
   * on this column without excluding the sentinel — it is shared by every
   * lead's station visits and would stitch unrelated leads together.
   */
  sessionId: string;
  /** Lead this event belongs to, if known (null for anonymous events like calc_done). */
  leadId?: string;
  /** Arbitrary, JSON-serialisable event data. */
  payload?: Record<string, unknown>;
}

/** Result of a save attempt. */
export interface SaveEventResult {
  ok: boolean;
  error?: string;
}

export interface EventStore {
  save(event: AppEvent): Promise<SaveEventResult>;
}

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance — fine for
 * local dev and confirming the flow without a database.
 */
class MemoryEventStore implements EventStore {
  async save(event: AppEvent): Promise<SaveEventResult> {
    // Visible in dev so we can confirm tracking without a DB.
    // eslint-disable-next-line no-console
    console.info("[events] saved (stub, not persisted)", event);
    return { ok: true };
  }
}

export const memoryEventStore: EventStore = new MemoryEventStore();

/**
 * Supabase-backed store. Inserts into the `events` table using the service-role client
 * (RLS-bypassing), so it must only run server-side.
 */
export class SupabaseEventStore implements EventStore {
  constructor(private readonly client: SupabaseClient) {}

  async save(event: AppEvent): Promise<SaveEventResult> {
    const { error } = await this.client.from("events").insert({
      session_id: event.sessionId,
      lead_id: event.leadId ?? null,
      type: event.type,
      payload: event.payload ?? null,
    });

    if (error) {
      console.error("[events] supabase insert failed", error.message);
      return { ok: false, error: "Could not record event." };
    }

    return { ok: true };
  }
}

/**
 * Return the active event store for the current environment (server-side only).
 * Supabase when configured; the in-memory stub otherwise (so local dev and tests work
 * with no database).
 */
export function getEventStore(): EventStore {
  const client = getServiceSupabase();
  return client ? new SupabaseEventStore(client) : memoryEventStore;
}
