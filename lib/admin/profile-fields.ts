/**
 * Validation for the two self-editable profile fields, display_name and avatar_url.
 *
 * Pure (no imports, no I/O) so it is unit-testable and usable from either side of the
 * wire. PATCH /api/admin/profile is the only caller today; keeping the rules here
 * rather than in the route means a second caller cannot bypass them — the same reason
 * the lead invariants live in lib/admin/lead-workflow.ts.
 *
 * Both normalisers collapse "" to null. Clearing a field is a legitimate edit, and
 * null is specifically what re-arms the display-name fallback chain
 * (display_name -> email local-part -> short id) rather than rendering a blank label.
 *
 * The length limits are mirrored by CHECK constraints in
 * supabase/migrations/20260728160000_profile_display_name.sql — change both together.
 */

/** Longest display name we accept. Mirrored by profiles_display_name_length_check. */
export const MAX_DISPLAY_NAME_LENGTH = 80;

/** Longest avatar URL we accept. Mirrored by profiles_avatar_url_length_check. */
export const MAX_AVATAR_URL_LENGTH = 2048;

/** Normalised value, or the reason it was rejected (a message fit to show a user). */
export type FieldResult =
  | { ok: true; value: string | null }
  | { ok: false; error: string };

/**
 * Accept `null` (clear the field) or a string; anything else is a malformed body.
 * Returns the trimmed string, or null when it trims to nothing.
 */
function trimmedOrNull(
  value: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "string") {
    return { ok: false, error: "Expected a string or null." };
  }
  const trimmed = value.trim();
  return { ok: true, value: trimmed.length > 0 ? trimmed : null };
}

/**
 * Validate a display name: trimmed, at most MAX_DISPLAY_NAME_LENGTH, and free of
 * control characters. The control-character guard is the non-obvious one — a pasted
 * newline or tab survives trim() in the middle of a string and would break the
 * single-line layouts this label renders into (sidebar, table cell, select option).
 */
export function normalizeDisplayName(value: unknown): FieldResult {
  const base = trimmedOrNull(value);
  if (!base.ok) return base;
  const name = base.value;
  if (name === null) return { ok: true, value: null };

  if (name.length > MAX_DISPLAY_NAME_LENGTH) {
    return {
      ok: false,
      error: `Display name must be ${MAX_DISPLAY_NAME_LENGTH} characters or fewer.`,
    };
  }
  if (/\p{Cc}/u.test(name)) {
    return { ok: false, error: "Display name cannot contain line breaks." };
  }
  return { ok: true, value: name };
}

/**
 * Validate an avatar URL: trimmed, at most MAX_AVATAR_URL_LENGTH, and parseable as an
 * absolute **https** URL.
 *
 * https-only is a security rule, not a style one: this string is fed straight to an
 * <Image> src, so allowing `javascript:` or `data:` would put attacker-chosen content
 * behind an admin's avatar, and plain `http:` would be mixed content on an https app.
 */
export function normalizeAvatarUrl(value: unknown): FieldResult {
  const base = trimmedOrNull(value);
  if (!base.ok) return base;
  const url = base.value;
  if (url === null) return { ok: true, value: null };

  if (url.length > MAX_AVATAR_URL_LENGTH) {
    return {
      ok: false,
      error: `Avatar URL must be ${MAX_AVATAR_URL_LENGTH} characters or fewer.`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: "Avatar URL must be a full URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Avatar URL must start with https://" };
  }
  return { ok: true, value: url };
}
