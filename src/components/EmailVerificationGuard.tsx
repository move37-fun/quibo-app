/**
 * Email Verification Guard
 *
 * Route guard that wraps protected screens and redirects unverified users
 * to the Profile tab with verify-email form (same chrome as sign-in: Account + cog + tab bar).
 *
 * Behavior:
 * - Renders children when the user is signed out, still loading, or email is verified.
 * - Redirects to `/(tabs)/profile?auth=verify-email` when the user is signed in but email is not verified.
 * - Skips redirect when already on the Profile tab (verify-email is shown there).
 *
 * @param children - React node(s) to render when access is allowed (no redirect).
 */
import { useSegments } from "expo-router";
import React, { useEffect } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useFadeNavigation } from "../hooks/useFadeNavigation";

export function EmailVerificationGuard({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, isEmailVerified, isLoading } = useAuth();
  const router = useFadeNavigation();
  const segments = useSegments();

  useEffect(() => {
    if (isLoading) return;
    if (!user) return;
    if (isEmailVerified) return;

    // Already on Profile tab: show verify-email there (no redirect).
    const isOnProfileTab =
      (segments as string[])[0] === "(tabs)" &&
      (segments as string[]).includes("profile");
    if (isOnProfileTab) return;

    router.replace("/(tabs)/profile?auth=verify-email");
  }, [user, isEmailVerified, isLoading, segments, router]);

  return <>{children}</>;
}

