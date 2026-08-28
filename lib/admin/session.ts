/**
 * Admin session + role resolution (server-only).
 *
 * Identity comes from the @supabase/ssr auth client (getUser, verifies the JWT);
 * the ROLE comes from a service-role read of `profiles` — never from a client-
 * trusted claim and never via an RLS policy (profiles has none, by design). This
 * split is why the anon auth client can't be used to escalate: it only proves who
 * you are; the service role decides what you can see.
 *
 * `AdminSession.actingAs` is the seam for a future "impersonate user" feature: the
 * server can carry a subject profile distinct from the real admin. In v1 it is
 * always undefined — nothing sets it — but callers can read it today.
 */

import "server-only";
import { redirect } from "next/navigation";
import { ADMIN_ROLE, type AppRole, roleHomePath } from "@/config/admin";
import { createAuthServerClient } from "@/lib/supabase/auth-server";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface Profile {
  id: string;
  email: string | null;
  role: AppRole;
  /**
   * Self-chosen name, null until set on /admin/profile. snake_case to match
   * NamedProfile so this row can be passed straight to displayNameFor.
   */
  display_name: string | null;
  /** Self-chosen https avatar URL, null until set. */
  avatar_url: string | null;
}

export interface AdminSession {
  /** The authenticated auth.users id. */
  userId: string;
  /** The real signed-in admin. */
  profile: Profile;
  /**
   * Impersonation subject, when acting as another user. Always undefined in v1
   * (impersonation is Phase 2) — present so the type/plumbing exists now.
   */
  actingAs?: Profile;
}

/**
 * Resolve the current user's profile (identity + role), or null if not signed in
 * or auth/DB is unconfigured. Falls back to a `user`-role profile if the row is
 * somehow missing (the handle_new_user trigger normally creates it), so an
 * authenticated-but-profileless user is never treated as an admin.
 */
export async function getCurrentProfile(): Promise<Profile | null> {
  const auth = await createAuthServerClient();
  if (!auth) return null;

  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return null;

  return profileForUserId(user);
}

/**
 * Resolve the Profile for an ALREADY-AUTHENTICATED auth user.
 *
 * Extracted from getCurrentProfile (behaviour-identical) so the customer MFA
 * gate — lib/auth/customer-session.ts — can reuse the role resolution without a
 * SECOND getUser() round trip: it has to fetch the user itself anyway, because
 * the enrolled-factor list lives on `user.factors`.
 *
 * Returns null ONLY when the service-role client is unconfigured. A missing
 * `profiles` row is NOT null — it falls back to the least-privilege `user` role,
 * exactly as before, so an authenticated-but-profileless user is never treated
 * as an admin.
 */
export async function profileForUserId(user: {
  id: string;
  email?: string | null;
}): Promise<Profile | null> {
  const svc = getServiceSupabase();
  if (!svc) return null;

  const { data } = await svc
    .from("profiles")
    .select("id, email, role, display_name, avatar_url")
    .eq("id", user.id)
    .single();

  if (!data) {
    // Safe default: authenticated but no profile row ⇒ least privilege.
    return {
      id: user.id,
      email: user.email ?? null,
      role: "user",
      display_name: null,
      avatar_url: null,
    };
  }
  return {
    id: data.id,
    email: data.email,
    role: data.role as AppRole,
    display_name: data.display_name,
    avatar_url: data.avatar_url,
  };
}

/**
 * Gate an admin-only server component/route: redirect to /login when signed out,
 * or to the role's home (/dashboard) when signed in but not an admin. Returns the
 * session when access is granted.
 */
export async function requireAdmin(): Promise<AdminSession> {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");
  if (profile.role !== ADMIN_ROLE) redirect(roleHomePath(profile.role));
  return { userId: profile.id, profile };
}
