/**
 * Native intent: rewrite incoming deep links so the app opens on the correct route.
 * Used when the app is launched from an external link (e.g. email confirmation, password reset).
 * Native-only; no effect on web. See https://docs.expo.dev/router/advanced/native-intent/
 */

const AUTH_VERIFY_EMAIL_PATH = 'verify-email';
const AUTH_RESET_PASSWORD_PATH = 'reset-password';
const AUTH_RESET_PASSWORD_PATH_LEGACY = 'auth/reset-password';
const AUTH_VERIFY_EMAIL_PATH_LEGACY = 'auth/verify-email';

export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string {
  if (!initial) return path;

  try {
    // path can be custom scheme (quiboapp://...) or full https URL when opened via Universal Link.
    const url = new URL(path, 'quiboapp://');
    const pathname = url.pathname?.replace(/^\//, '') || url.hostname || '';
    const search = url.search?.replace(/^\?/, '') || '';

    const isVerifyEmail =
      pathname.includes(AUTH_VERIFY_EMAIL_PATH) ||
      path.includes(AUTH_VERIFY_EMAIL_PATH) ||
      path.includes(AUTH_VERIFY_EMAIL_PATH_LEGACY);
    const isResetPassword =
      pathname.includes(AUTH_RESET_PASSWORD_PATH) ||
      pathname.includes(AUTH_RESET_PASSWORD_PATH_LEGACY) ||
      path.includes(AUTH_RESET_PASSWORD_PATH) ||
      path.includes(AUTH_RESET_PASSWORD_PATH_LEGACY);

    if (isVerifyEmail) return `/(auth)/verify-email${search ? `?${search}` : ''}`;
    if (isResetPassword) return '/(auth)/reset-password';

    return path;
  } catch {
    return '/';
  }
}
