/**
 * Admin management (server-only): list profiles, invite/promote admins, and change
 * an existing profile's role (promote or revoke admin access).
 *
 * Inviting uses the service-role admin API (auth.admin.inviteUserByEmail), which
 * creates the auth user and emails an invite. The handle_new_user trigger creates
 * the matching profile (role 'user'); we then elevate it to 'admin' and stamp
 * invited_by. If the person already has an account, we just promote the existing
 * profile. All of this is service-role only — there is no client-reachable path.
 */

import "server-only";
import { ADMIN_ROLE, type AppRole } from "@/config/admin";
import { getAdminSupabase } from "@/lib/admin/data";
import {
  checkRoleChange,
  type RoleChangeRefusal,
} from "@/lib/admin/role-change";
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
        .update({ role: ADMIN_ROLE, invited_by: invitedBy }, { count: "exact" })
        .eq("email", email);
      if (updErr) return { ok: false, error: updErr.message };
      if (!count)
        return { ok: false, error: "User exists but has no profile yet." };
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

export type SetRoleResult =
  /** `previousRole` is the target's role before the change, for the audit trail. */
  | { ok: true; role: AppRole; previousRole: AppRole }
  | { ok: false; error: string; reason?: RoleChangeRefusal };

/**
 * Change `targetId`'s role, enforcing the two lockout guards server-side.
 *
 * `actorId` is the signed-in admin making the change — it is what makes the
 * self-demotion guard possible, so callers must pass the SESSION's id, never a
 * client-supplied one. The guards themselves live in the pure checkRoleChange
 * (lib/admin/role-change.ts) and are unit-tested there.
 *
 * Note the admin count and the update are not in one transaction: two admins
 * revoking each other at the same instant could in principle both pass the
 * last-admin check. That is acceptable here — the recovery is re-running
 * scripts/seed-admins.mjs — and avoiding it would need an RPC/serialisable
 * transaction for a two-person team's edge case.
 */
export async function setProfileRole(
  targetId: string,
  nextRole: AppRole,
  actorId: string,
): Promise<SetRoleResult> {
  const svc = getAdminSupabase();

  const { data: target, error: targetErr } = await svc
    .from("profiles")
    .select("id, role")
    .eq("id", targetId)
    .maybeSingle();
  if (targetErr) return { ok: false, error: targetErr.message };
  if (!target) return { ok: false, error: "No matching profile." };

  // Kept for the audit row: the route only knows the role it asked for, and re-reading
  // the row there would duplicate this query and open a time-of-check window.
  const previousRole = (target as { role: AppRole }).role;

  // Count admins so the last-admin guard has something to compare against.
  const { count, error: countErr } = await svc
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("role", ADMIN_ROLE);
  if (countErr) return { ok: false, error: countErr.message };

  const verdict = checkRoleChange({
    actorId,
    targetId,
    targetCurrentRole: previousRole,
    nextRole,
    adminCount: count ?? 0,
  });
  if (!verdict.allowed) {
    return {
      ok: false,
      error: verdict.message ?? "That role change isn't allowed.",
      reason: verdict.reason ?? undefined,
    };
  }

  const { error: updErr } = await svc
    .from("profiles")
    .update({ role: nextRole })
    .eq("id", targetId);
  if (updErr) return { ok: false, error: updErr.message };

  return { ok: true, role: nextRole, previousRole };
}
