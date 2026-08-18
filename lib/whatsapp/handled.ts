/**
 * Marking a WhatsApp thread as needing no reply — the only thing besides an actual reply
 * that clears the awaiting-reply badge. Server-only.
 *
 * THE NEWEST INBOUND MESSAGE IS RESOLVED HERE, NOT SENT BY THE CLIENT. A stale browser tab
 * would otherwise stamp an older message while a newer one — arrived since the staff member
 * last looked — stayed unhandled and still counted. Worse, the badge would clear for a
 * thread that is genuinely owed a reply. So the caller names a contact; this names the row.
 *
 * Undo clears BOTH columns rather than keeping the actor: an undone dismissal is not a
 * dismissal by someone, and the audit trail already records both directions.
 */

import "server-only";
import { getAdminSupabase } from "@/lib/admin/data";

export type SetHandledResult =
  | { ok: true; messageId: string }
  | { ok: false; reason: "no_inbound" | "read_failed" | "write_failed" };

/**
 * Stamp (or clear) `handled_at`/`handled_by` on the newest inbound message from `contact`.
 *
 * @param contact The customer's E.164 number — inbound messages carry it as `from_number`.
 * @param handled True to dismiss, false to undo.
 * @param adminId The acting admin's profile id, recorded in `handled_by`.
 */
export async function setThreadHandled(
  contact: string,
  handled: boolean,
  adminId: string | null,
): Promise<SetHandledResult> {
  try {
    // getAdminSupabase() throws synchronously when Supabase is unconfigured, so it must
    // sit INSIDE the try — mirroring newestMessages()/leadNamesFor() in conversations.ts,
    // which both acquire the client inside their own try block for the same reason.
    const db = getAdminSupabase();
    const { data, error } = await db
      .from("whatsapp_messages")
      .select("id")
      .eq("direction", "inbound")
      .eq("from_number", contact)
      .order("sent_at", { ascending: false })
      .limit(1);
    if (error || !data) return { ok: false, reason: "read_failed" };
    const newest = (data as { id: string }[])[0];
    // No inbound message means there is no thread to dismiss — a 404 for the caller,
    // not a silent success that would imply state we never wrote.
    if (!newest) return { ok: false, reason: "no_inbound" };

    const { error: writeError } = await db
      .from("whatsapp_messages")
      .update(
        handled
          ? { handled_at: new Date().toISOString(), handled_by: adminId }
          : { handled_at: null, handled_by: null },
      )
      .eq("id", newest.id);
    if (writeError) return { ok: false, reason: "write_failed" };
    return { ok: true, messageId: newest.id };
  } catch {
    // Mirrors newestMessages(): a thrown client must not become a 500 for the caller.
    return { ok: false, reason: "read_failed" };
  }
}
