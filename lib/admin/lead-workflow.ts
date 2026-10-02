/** Admin-only lead ownership and notes, using the service-role client. */

import "server-only";
import { ADMIN_ROLE } from "@/config/admin";
import { listProfiles } from "@/lib/admin/admins";
import { fetchById, fetchWhere, getAdminSupabase } from "@/lib/admin/data";
import { type NamedProfile, profileNameMap } from "@/lib/admin/display-name";

export const MAX_NOTE_LENGTH = 4000;

export interface LeadNote {
  id: string;
  body: string;
  createdAt: string | null;
  authorId: string | null;
  authorName: string | null;
}

export type WorkflowErrorCode =
  | "not_found"
  | "invalid_assignee"
  | "write_failed";
export type LeadWorkflowResult =
  | {
      ok: true;
      assignedTo: string | null;
      previousAssignedTo: string | null;
      changed: boolean;
    }
  | { ok: false; code: WorkflowErrorCode; error: string };

export async function listAdminProfiles(): Promise<NamedProfile[]> {
  const profiles = await listProfiles();
  return profiles
    .filter((profile) => profile.role === ADMIN_ROLE)
    .map((profile) => ({
      id: profile.id,
      email: profile.email,
      display_name: profile.display_name,
    }));
}

export async function listLeadNotes(leadId: string): Promise<LeadNote[]> {
  const [rows, profiles] = await Promise.all([
    fetchWhere("lead_notes", "lead_id", leadId, {
      select: "id, body, created_at, author_id",
    }),
    listProfiles(),
  ]);
  const names = profileNameMap(profiles);
  return rows.map((row) => {
    const authorId = (row.author_id as string) ?? null;
    return {
      id: String(row.id),
      body: String(row.body ?? ""),
      createdAt: (row.created_at as string) ?? null,
      authorId,
      authorName: authorId ? (names[authorId] ?? null) : null,
    };
  });
}

export async function addLeadNote(
  leadId: string,
  authorId: string | null,
  body: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const text = body.trim();
  if (!text) return { ok: false, error: "Note is empty." };
  if (text.length > MAX_NOTE_LENGTH) {
    return { ok: false, error: `Note exceeds ${MAX_NOTE_LENGTH} characters.` };
  }
  const { error } = await getAdminSupabase()
    .from("lead_notes")
    .insert({ lead_id: leadId, author_id: authorId, body: text });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function updateLeadWorkflow(
  leadId: string,
  assignedTo: string | null,
): Promise<LeadWorkflowResult> {
  const current = await fetchById("leads", leadId, "id, assigned_to");
  if (!current) {
    return { ok: false, code: "not_found", error: "Lead not found." };
  }
  const previousAssignedTo = (current.assigned_to as string) ?? null;
  if (assignedTo !== null) {
    const admins = await listAdminProfiles();
    if (!admins.some((admin) => admin.id === assignedTo)) {
      return {
        ok: false,
        code: "invalid_assignee",
        error: "Assignee is not an admin.",
      };
    }
  }
  if (assignedTo === previousAssignedTo) {
    return { ok: true, assignedTo, previousAssignedTo, changed: false };
  }
  const { error } = await getAdminSupabase()
    .from("leads")
    .update({ assigned_to: assignedTo })
    .eq("id", leadId);
  if (error) {
    return { ok: false, code: "write_failed", error: error.message };
  }
  return { ok: true, assignedTo, previousAssignedTo, changed: true };
}
