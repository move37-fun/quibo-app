/**
 * Marking a WhatsApp thread as needing no reply — the only thing besides an actual reply
 * that clears the awaiting-reply badge. Server-only.
 *
 * THE NEWEST INBOUND MESSAGE IS RESOLVED HERE, NOT SENT BY THE CLIENT. A stale browser tab
 * would otherwise stamp an older message while a newer one — arrived since the staff member
 * last looked — stayed unhandled and still counted. So the caller names a contact, not a
 * row; this names the row.
 *
 * That resolution alone is NOT enough to stop the sharper version of the same problem: the
 * newest inbound message can change BETWEEN when the client rendered the thread and when the
 * staff member clicks the button (AutoRefresh only polls every 15s), so resolving fresh at
 * write time can just as easily stamp a message nobody has read. `expectedMessageId` is the
 * fix — a compare-and-swap. The caller sends the id of the newest message it actually
 * rendered; if the server resolves a different row, nothing is written and the caller is
 * told to look again. Server-side resolution on its own does not prevent that race — it
 * causes it, until it's paired with this check.
 *
 * Undo clears BOTH columns rather than keeping the actor: an undone dismissal is not a
 * dismissal by someone, and the audit trail already records both directions.
 */

import "server-only";
import { getAdminSupabase } from "@/lib/admin/data";

export type SetHandledResult =
  | { ok: true; messageId: string; leadId: string | null }
  | {
      ok: false;
      reason: "no_inbound" | "stale" | "read_failed" | "write_failed";
    };

/**
 * Stamp (or clear) `handled_at`/`handled_by` on the newest inbound message from `contact`,
 * but only if that message is still the one the caller expects.
 *
 * @param contact The customer's E.164 number — inbound messages carry it as `from_number`.
 * @param handled True to dismiss, false to undo.
 * @param adminId The acting admin's profile id, recorded in `handled_by`.
 * @param expectedMessageId The id of the newest message the CALLER rendered. If the
 *   server resolves a different row (a new message arrived since), the write is refused —
 *   this is a compare-and-swap, not a hint.
 */
export async function setThreadHandled(
  contact: string,
  handled: boolean,
  adminId: string | null,
  expectedMessageId: string,
): Promise<SetHandledResult> {
  try {
    // getAdminSupabase() throws synchronously when Supabase is unconfigured, so it must
    // sit INSIDE the try — mirroring newestMessages()/leadNamesFor() in conversations.ts,
    // which both acquire the client inside their own try block for the same reason.
    const db = getAdminSupabase();
    const { data, error } = await db
      .from("whatsapp_messages")
      .select("id, lead_id")
      .eq("direction", "inbound")
      .eq("from_number", contact)
      // Nulls last + an id tiebreak: the same rule as getAllMessages()/newestMessages()
      // in conversations.ts, so every "newest message" read in the app agrees. Without
      // nullsFirst: false, Postgres's default NULLS FIRST on a descending order would let
      // an untimestamped row win this resolution over a genuinely newer, timestamped one.
      .order("sent_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .limit(1);
    if (error || !data) return { ok: false, reason: "read_failed" };
    const newest = (data as { id: string; lead_id: string | null }[])[0];
    // No inbound message means there is no thread to dismiss — a 404 for the caller,
    // not a silent success that would imply state we never wrote.
    if (!newest) return { ok: false, reason: "no_inbound" };
    // The compare-and-swap: if a message has arrived since the caller last rendered the
    // thread, refuse rather than stamp a row nobody has actually seen.
    if (newest.id !== expectedMessageId) return { ok: false, reason: "stale" };

    const { error: writeError } = await db
      .from("whatsapp_messages")
      .update(
        handled
          ? { handled_at: new Date().toISOString(), handled_by: adminId }
          : { handled_at: null, handled_by: null },
      )
      .eq("id", newest.id);
    if (writeError) return { ok: false, reason: "write_failed" };
    return { ok: true, messageId: newest.id, leadId: newest.lead_id };
  } catch {
    // Mirrors newestMessages(): a thrown client must not become a 500 for the caller.
    return { ok: false, reason: "read_failed" };
  }
}
