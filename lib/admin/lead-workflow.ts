/**
 * Lead workflow writes (server-only): pipeline status, owner, and the notes
 * timeline. The first write-shaped feature in the admin dashboard beyond sending a
 * message and inviting an admin.
 *
 * Everything goes through the SERVICE-ROLE client — `leads` and `lead_notes` both
 * have RLS on with no policies, so there is no client-reachable path. Callers are
 * the admin-gated /api/admin/leads/[id]* routes.
 *
 * Invariants live HERE rather than in the routes, so a second caller can't bypass
 * them: a status must be a known stage, and an owner must be an actual admin.
 */

import "server-only";
import { ADMIN_ROLE } from "@/config/admin";
import { listProfiles } from "@/lib/admin/admins";
import { fetchById, fetchWhere, getAdminSupabase } from "@/lib/admin/data";
import { type NamedProfile, profileNameMap } from "@/lib/admin/display-name";
import { isLeadStatus, type LeadStatus } from "@/lib/admin/lead-status";
import { statusStyle } from "@/lib/admin/status";

export type LeadNoteKind = "note" | "status_change";

/** Longest note we accept — a guard against an accidental paste, not a rule. */
export const MAX_NOTE_LENGTH = 4000;

export interface LeadNote {
  id: string;
  kind: LeadNoteKind;
  body: string;
  createdAt: string | null;
  authorId: string | null;
  /** Resolved display name, or null when the author's profile is gone. */
  authorName: string | null;
}

export interface LeadWorkflowPatch {
  status?: LeadStatus;
  /** Profile id of the new owner, or null to unassign. Absent ⇒ leave unchanged. */
  assignedTo?: string | null;
}

export type WorkflowErrorCode =
  | "not_found"
  | "invalid_status"
  | "invalid_assignee"
  | "write_failed";

export type LeadWorkflowResult =
  | {
      ok: true;
      status: string;
      assignedTo: string | null;
      changed: boolean;
      /**
       * Values as they were before this call, so the caller can record before → after
       * and tell WHICH field moved. `changed` is a single boolean covering both, and
       * the route only ever knows the values it asked for — it cannot reconstruct
       * either of these. Flat rather than a nested `changes` object: one less shape to
       * reason about, and it composes with the fields above.
       */
      previousStatus: string | null;
      previousAssignedTo: string | null;
    }
  | { ok: false; code: WorkflowErrorCode; error: string };

/** Admins only — the owner picker must not offer non-admin profiles. */
export async function listAdminProfiles(): Promise<NamedProfile[]> {
  const profiles = await listProfiles();
  return profiles
    .filter((p) => p.role === ADMIN_ROLE)
    .map((p) => ({
      id: p.id,
      email: p.email,
      display_name: p.display_name,
    }));
}

/**
 * The lead's timeline, newest first, with author ids resolved to display names.
 *
 * Two queries rather than a PostgREST embed: `profiles` is a handful of rows, and
 * resolving names in code avoids coupling to an auto-generated FK constraint name.
 */
export async function listLeadNotes(leadId: string): Promise<LeadNote[]> {
  const [rows, profiles] = await Promise.all([
    fetchWhere("lead_notes", "lead_id", leadId, {
      select: "id, kind, body, created_at, author_id",
    }),
    listProfiles(),
  ]);
  const names = profileNameMap(profiles);

  return rows.map((r) => {
    const authorId = (r.author_id as string) ?? null;
    return {
      id: String(r.id),
      kind: (r.kind as LeadNoteKind) ?? "note",
      body: String(r.body ?? ""),
      createdAt: (r.created_at as string) ?? null,
      authorId,
      authorName: authorId ? (names[authorId] ?? null) : null,
    };
  });
}

/**
 * Append a note. `kind` is 'status_change' only for the entries this module writes
 * itself — human notes from the API route are always 'note'.
 */
export async function addLeadNote(
  leadId: string,
  authorId: string | null,
  body: string,
  kind: LeadNoteKind = "note",
): Promise<{ ok: true } | { ok: false; error: string }> {
  const text = body.trim();
  if (!text) return { ok: false, error: "Note is empty." };
  if (text.length > MAX_NOTE_LENGTH) {
    return { ok: false, error: `Note exceeds ${MAX_NOTE_LENGTH} characters.` };
  }

  const { error } = await getAdminSupabase()
    .from("lead_notes")
    .insert({ lead_id: leadId, author_id: authorId, kind, body: text });

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/**
 * Update status and/or owner, and record a status transition on the timeline.
 *
 * Reads the current row first so we know the `from` status and can skip a no-op
 * (re-picking the same value must not litter the timeline). The system note is
 * appended only AFTER a successful update, so a failed write leaves no phantom
 * entry. A note that fails to insert does not fail the update — the status change
 * is the user's intent; the trail is a side effect.
 */
export async function updateLeadWorkflow(
  leadId: string,
  patch: LeadWorkflowPatch,
  actorId: string | null,
): Promise<LeadWorkflowResult> {
  const current = await fetchById("leads", leadId, "id, status, assigned_to");
  if (!current) {
    return { ok: false, code: "not_found", error: "Lead not found." };
  }

  const currentStatus = (current.status as string) ?? null;
  const currentAssignee = (current.assigned_to as string) ?? null;

  const update: Record<string, unknown> = {};

  if (patch.status !== undefined) {
    if (!isLeadStatus(patch.status)) {
      return {
        ok: false,
        code: "invalid_status",
        error: `Unknown status: ${String(patch.status)}`,
      };
    }
    if (patch.status !== currentStatus) update.status = patch.status;
  }

  if (patch.assignedTo !== undefined) {
    if (patch.assignedTo !== null) {
      // Never trust a client-supplied uuid: it must be an actual admin.
      const admins = await listAdminProfiles();
      if (!admins.some((a) => a.id === patch.assignedTo)) {
        return {
          ok: false,
          code: "invalid_assignee",
          error: "Assignee is not an admin.",
        };
      }
    }
    if (patch.assignedTo !== currentAssignee) {
      update.assigned_to = patch.assignedTo;
    }
  }

  // Nothing actually changed — report success without touching the row.
  if (Object.keys(update).length === 0) {
    return {
      ok: true,
      status: currentStatus ?? "",
      assignedTo: currentAssignee,
      changed: false,
      previousStatus: currentStatus,
      previousAssignedTo: currentAssignee,
    };
  }

  const { error } = await getAdminSupabase()
    .from("leads")
    .update(update)
    .eq("id", leadId);

  if (error) {
    return { ok: false, code: "write_failed", error: error.message };
  }

  // Trail entry for the status move only. Labels come from statusStyle so the row
  // reads the same in the timeline, in a badge, and in raw SQL.
  if (typeof update.status === "string") {
    const from = currentStatus ? statusStyle(currentStatus).label : "–";
    const to = statusStyle(update.status).label;
    await addLeadNote(
      leadId,
      actorId,
      `Status: ${from} → ${to}`,
      "status_change",
    );
  }

  return {
    ok: true,
    status: (update.status as string) ?? currentStatus ?? "",
    assignedTo:
      update.assigned_to !== undefined
        ? ((update.assigned_to as string) ?? null)
        : currentAssignee,
    changed: true,
    previousStatus: currentStatus,
    previousAssignedTo: currentAssignee,
  };
}
