/**
 * Admin management (server-only): list profiles and invite/promote admins.
 *
 * Inviting uses the service-role admin API (auth.admin.inviteUserByEmail), which
 * creates the auth user and emails an invite. The handle_new_user trigger creates
 * the matching profile (role 'user'); we then elevate it to 'admin' and stamp
 * invited_by. If the person already has an account, we just promote the existing
 * profile. All of this is service-role only — there is no client-reachable path.
 */

import "server-only";
import { getAdminSupabase } from "@/lib/admin/data";
import { ADMIN_ROLE } from "@/config/admin";
import { readEnv } from "@/lib/env";

export interface ProfileRow {
  id: string;
  email: string | null;
  role: string;
  created_at: string | null;
  invited_by: string | null;
}

/** All profiles, newest first. */
export async function listProfiles(): Promise<ProfileRow[]> {
  const { data, error } = await getAdminSupabase()
    .from("profiles")
    .select("id, email, role, created_at, invited_by")
    .order("created_at", { ascending: false });
  if (error) throw new Error(`listProfiles failed: ${error.message}`);
  return (data ?? []) as unknown as ProfileRow[];
}

export type InviteResult =
  | { ok: true; status: "invited" | "promoted" }
  | { ok: false; error: string };

/**
 * Invite `email` as an admin, or promote them if they already have an account.
 * `invitedBy` is the acting admin's user id (for the audit trail).
 */
export async function inviteAdminByEmail(
  email: string,
  invitedBy: string,
): Promise<InviteResult> {
  const svc = getAdminSupabase();
  const base = readEnv("BASE_URL");
  const redirectTo = base ? `${base}/auth/callback` : undefined;

  const { data, error } = await svc.auth.admin.inviteUserByEmail(
    email,
    redirectTo ? { redirectTo } : undefined,
  );

  if (error) {
    // Already registered ⇒ promote the existing profile instead of failing.
    const alreadyExists = /already|registered|exists/i.test(error.message);
    if (alreadyExists) {
      const { error: updErr, count } = await svc
        .from("profiles")
        .update(
          { role: ADMIN_ROLE, invited_by: invitedBy },
          { count: "exact" },
        )
        .eq("email", email);
      if (updErr) return { ok: false, error: updErr.message };
      if (!count) return { ok: false, error: "User exists but has no profile yet." };
      return { ok: true, status: "promoted" };
    }
    return { ok: false, error: error.message };
  }

  const userId = data.user?.id;
  if (!userId) return { ok: false, error: "Invite returned no user." };

  // Elevate the trigger-created profile to admin (idempotent upsert).
  const { error: upsertErr } = await svc
    .from("profiles")
    .upsert(
      { id: userId, email, role: ADMIN_ROLE, invited_by: invitedBy },
      { onConflict: "id" },
    );
  if (upsertErr) return { ok: false, error: upsertErr.message };
  return { ok: true, status: "invited" };
}
