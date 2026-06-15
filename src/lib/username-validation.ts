/**
 * Username rules match DB trigger `normalize_username` and `handle_new_user`:
 * 3–30 chars, lowercase ASCII letters, digits, underscore, dot, hyphen;
 * first and last character must be alphanumeric (not ._-).
 */

/** Min/max length enforced in PostgreSQL on profiles.username. */
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;

/**
 * Allowed charset with alphanumeric ends — mirrors
 * `^[a-z0-9]([a-z0-9_.-]*[a-z0-9])?$` in migrations.
 */
export const USERNAME_ALLOWED_REGEX =
  /^[a-z0-9]([a-z0-9_.-]*[a-z0-9])?$/;

/** True when trimmed value passes length + pattern (same as DB acceptance). */
export function isValidUsername(trimmed: string): boolean {
  if (
    trimmed.length < USERNAME_MIN_LENGTH ||
    trimmed.length > USERNAME_MAX_LENGTH
  ) {
    return false;
  }
  return USERNAME_ALLOWED_REGEX.test(trimmed);
}
