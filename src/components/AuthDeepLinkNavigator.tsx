/**
 * Consumes AuthContext's pendingDeepLinkHref and navigates to that route after
 * the app was opened from an auth deep link (email confirmation or reset password).
 * Renders nothing; must be mounted inside AuthProvider and router context.
 */
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { useAuth } from "../contexts/AuthContext";

export function AuthDeepLinkNavigator() {
  const router = useRouter();
  const { pendingDeepLinkHref, clearPendingDeepLinkHref } = useAuth();

  useEffect(() => {
    if (!pendingDeepLinkHref) return;
    const href = pendingDeepLinkHref;
    clearPendingDeepLinkHref();
    // Defer replace so it runs after the first navigation cycle (e.g. index → (tabs)).
    setTimeout(() => {
      router.replace(href as never);
    }, 0);
  }, [pendingDeepLinkHref, clearPendingDeepLinkHref, router]);

  return null;
}
