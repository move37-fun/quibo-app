/**
 * Admin management (server-only): list profiles, invite/promote admins, change an
 * existing profile's role (promote or revoke admin access), and mint an out-of-band
 * sign-in link for a profile whose login email never arrived.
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
  /** Self-chosen name, null until set on /admin/profile. */
  display_name: string | null;
  /** Self-chosen https avatar URL, null until set. */
  avatar_url: string | null;
}

/**
 * All profiles, newest first.
 *
 * `display_name` must stay in this select: the row is handed straight to
 * profileNameMap (lib/admin/display-name.ts) by the lead notes timeline and the
 * data tables, so dropping the column silently reverts those surfaces to emails.
 */
export async function listProfiles(): Promise<ProfileRow[]> {
  const { data, error } = await getAdminSupabase()
    .from("profiles")
    .select("id, email, role, created_at, invited_by, display_name, avatar_url")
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

export type LoginLinkResult =
  | { ok: true; link: string; email: string; role: AppRole }
  | { ok: false; error: string; reason?: "not_found" };

/**
 * Mint a single-use sign-in link for an EXISTING profile.
 *
 * Why this exists: every route to a session today depends on an email arriving —
 * signInWithOtp from the login form, inviteUserByEmail from the invite. When that email
 * doesn't land (new domain, spam filter, Supabase's SMTP rate limit) the person is locked
 * out and the only recovery is running scripts/seed-admins.mjs by hand. This gives an
 * admin an out-of-band path: generate the link, hand it over directly.
 *
 * ---------------------------------------------------------------------------
 * The target is a profile ID, and the email is read from that row — NEVER passed in.
 * ---------------------------------------------------------------------------
 * generateLink CREATES the user when the address has no account (that is documented
 * behaviour for the magiclink/invite/signup types). So a variant of this function taking
 * an email would not be "mint a link for a colleague", it would be "provision an account
 * for any address the caller names, then hand back a session for it" — an
 * account-creation backdoor wearing a login-link costume. Deriving the address from an
 * existing profiles row makes that unreachable by construction, which is the same
 * reasoning as updateOwnProfile taking its id from the session rather than the body.
 *
 * Lifetime is NOT ours to set: generateLink takes no expiry argument, so the link lives
 * as long as the Supabase project's email-OTP expiry (mailer_otp_exp, 1h by default).
 * There is deliberately no TTL constant in config/ to look for. Single use is enforced by
 * GoTrue — verifyOtp consumes the token — not by us.
 */
export async function createLoginLink(
  profileId: string,
): Promise<LoginLinkResult> {
  const svc = getAdminSupabase();

  // Absolute and pre-configured, with no localhost fallback — same rule as the CIS
  // upload link (lib/cis-documents/store.ts): a link that gets pasted into WhatsApp must
  // never be relative or point at a developer's machine.
  const base = readEnv("BASE_URL")?.replace(/\/+$/, "");
  if (!base) {
    console.error(
      "[admin] BASE_URL is not configured; cannot mint a login link",
    );
    return { ok: false, error: "Login links aren't configured." };
  }

  const { data: profile, error: lookupError } = await svc
    .from("profiles")
    .select("id, email, role")
    .eq("id", profileId)
    .maybeSingle();
  if (lookupError) return { ok: false, error: lookupError.message };
  if (!profile)
    return { ok: false, error: "No matching profile.", reason: "not_found" };

  const { email, role } = profile as { email: string | null; role: AppRole };
  if (!email) {
    // A profile with no address can't be a link target: generateLink is keyed by email,
    // and inventing one here would create a second account rather than reach this one.
    return { ok: false, error: "That profile has no email address." };
  }

  const { data, error } = await svc.auth.admin.generateLink({
    type: "magiclink",
    email,
  });
  if (error) return { ok: false, error: error.message };

  const hashedToken = data.properties?.hashed_token;
  if (!hashedToken)
    return { ok: false, error: "Link generation returned no token." };

  // Built from hashed_token, deliberately ignoring the returned `action_link`. That link
  // points at Supabase's own /auth/v1/verify, which completes by redirecting with the
  // tokens in a URL *fragment* — unreadable by a server route, so our callback would see
  // nothing. Handing the token hash to our own route lets it call verifyOtp server-side
  // and set the session cookies itself.
  const link = `${base}/auth/callback?token_hash=${encodeURIComponent(hashedToken)}&type=magiclink`;

  return { ok: true, link, email, role };
}

/** Fields a person may change about themselves. Absent key ⇒ leave unchanged. */
export interface OwnProfilePatch {
  display_name?: string | null;
  avatar_url?: string | null;
}

export type UpdateProfileResult =
  | { ok: true; patch: OwnProfilePatch }
  | { ok: false; error: string };

/**
 * Update the caller's OWN profile fields.
 *
 * `profileId` must be the signed-in user's id, taken from the session — never from a
 * request body. That is the entire authorisation model here: there is no "edit another
 * admin's profile" path to guard, because the target id is not an input the caller
 * controls. Contrast setProfileRole, which DOES act on another profile and therefore
 * needs the lockout guards.
 *
 * Role and email are deliberately not patchable: role goes through setProfileRole, and
 * email is the login identity (changing it is an auth-level operation, not a profile edit).
 *
 * Values must already be normalised by lib/admin/profile-fields.ts.
 */
export async function updateOwnProfile(
  profileId: string,
  patch: OwnProfilePatch,
): Promise<UpdateProfileResult> {
  if (Object.keys(patch).length === 0) {
    return { ok: false, error: "Nothing to update." };
  }

  const { error } = await getAdminSupabase()
    .from("profiles")
    .update(patch)
    .eq("id", profileId);

  if (error) return { ok: false, error: error.message };
  return { ok: true, patch };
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
