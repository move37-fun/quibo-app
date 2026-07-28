/**
 * Role-change guards for admin management. Pure + framework-agnostic (no Supabase,
 * no "server-only") so the two footguns below can be unit-tested directly — the same
 * shape as lib/admin/status.ts and lib/admin/phone.ts.
 *
 * The guards exist because demoting is irreversible from the UI's point of view: an
 * admin who removes their own access, or the last admin who removes theirs, locks
 * everyone out of /admin and can only be recovered by running SQL by hand or
 * re-running scripts/seed-admins.mjs. Both refusals are enforced SERVER-SIDE (see
 * setProfileRole in lib/admin/admins.ts) — the UI merely mirrors them.
 */

import type { AppRole } from "@/config/admin";
import { ADMIN_ROLE } from "@/config/admin";

/** Machine-readable refusal codes, for the API layer to branch on. */
export type RoleChangeRefusal = "self_demotion" | "last_admin";

export interface RoleChangeCheck {
  allowed: boolean;
  /** Refusal code, or null when the change is allowed. */
  reason: RoleChangeRefusal | null;
  /** Human-readable refusal, or null when the change is allowed. */
  message: string | null;
}

export interface RoleChangeInput {
  /** The signed-in admin performing the change. */
  actorId: string;
  /** The profile being changed. */
  targetId: string;
  /** The target's role BEFORE the change. */
  targetCurrentRole: AppRole;
  /** The role being applied. */
  nextRole: AppRole;
  /** How many admins exist right now, including the target if they are one. */
  adminCount: number;
}

const ALLOWED: RoleChangeCheck = { allowed: true, reason: null, message: null };

function refuse(reason: RoleChangeRefusal, message: string): RoleChangeCheck {
  return { allowed: false, reason, message };
}

/**
 * Decide whether a role change may proceed. Only ever refuses a change that REMOVES
 * admin access — promotions are always fine, and re-applying a role someone already
 * holds is a harmless no-op.
 *
 * Self-demotion is checked before the last-admin case so that an admin who is both
 * gets the more actionable of the two messages.
 */
export function checkRoleChange(input: RoleChangeInput): RoleChangeCheck {
  const removesAdmin =
    input.targetCurrentRole === ADMIN_ROLE && input.nextRole !== ADMIN_ROLE;

  // Nothing else can lock anyone out, so allow every non-removal outright.
  if (!removesAdmin) return ALLOWED;

  if (input.actorId === input.targetId) {
    return refuse(
      "self_demotion",
      "You can't remove your own admin access. Ask another admin to do it.",
    );
  }

  if (input.adminCount <= 1) {
    return refuse(
      "last_admin",
      "This is the last admin — promote someone else before removing this one.",
    );
  }

  return ALLOWED;
}
