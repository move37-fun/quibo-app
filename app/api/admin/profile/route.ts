/**
 * Admin-only: edit your OWN profile — display name and avatar URL.
 *
 * Gated by requireAdminApi() like every sibling route. The profile written is always
 * `gate.session`'s, never an id from the body: this endpoint has no "which profile"
 * parameter by design, so there is nothing to guard against and no way to rename
 * someone else by crafting a request. Role and email are not editable here.
 *
 * Validation lives in lib/admin/profile-fields.ts (pure, unit-tested) rather than
 * inline, so the https-only avatar rule can't drift between callers.
 *
 * Audited as `profile_updated`: a display name is how this person is attributed on
 * every note they've written and every lead they own, so a rename rewrites the
 * apparent history retroactively. The trail records WHICH fields changed, not their
 * values — consistent with the metadata PII rule in lib/admin/audit.ts.
 */

import { type NextRequest, NextResponse } from "next/server";
import { type OwnProfilePatch, updateOwnProfile } from "@/lib/admin/admins";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import {
  normalizeAvatarUrl,
  normalizeDisplayName,
} from "@/lib/admin/profile-fields";

// Mutates — never prerender or cache.
export const dynamic = "force-dynamic";

export async function PATCH(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as {
    display_name?: unknown;
    avatar_url?: unknown;
  } | null;
  if (!body) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const patch: OwnProfilePatch = {};

  // Absence (not nullishness) is what leaves a field alone — an explicit null is a
  // deliberate "clear this". Same convention as PATCH /api/admin/leads/[id].
  if ("display_name" in body) {
    const result = normalizeDisplayName(body.display_name);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, code: "invalid_display_name" },
        { status: 400 },
      );
    }
    patch.display_name = result.value;
  }

  if ("avatar_url" in body) {
    const result = normalizeAvatarUrl(body.avatar_url);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, code: "invalid_avatar_url" },
        { status: 400 },
      );
    }
    patch.avatar_url = result.value;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "nothing_to_update" }, { status: 400 });
  }

  const result = await updateOwnProfile(profile.id, patch);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }

  await logAdminAction({
    action: "profile_updated",
    actor: profile,
    subjectType: "profile",
    subjectId: profile.id,
    // Field names only — never the values. Whether a name was set is the auditable
    // fact; what it was set to is readable from the profile itself.
    metadata: { fields: Object.keys(patch) },
  });

  return NextResponse.json({ ok: true, ...patch });
}
