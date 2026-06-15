/**
 * Authentication Layout
 *
 * Layout wrapper for authentication-related screens (sign-in, sign-up, reset-password, verify-email).
 * Bottom navigation bar is not shown on auth pages.
 * FadeNavigationProvider scoped here for auth screens that use useFadeNavigation.
 */
import { Stack } from "expo-router";
import React from "react";
import { DEFAULT_STACK_SCREEN_OPTIONS } from "../../constants/navigation";
import { FadeNavigationProvider } from "../../contexts/FadeNavigationContext";

export default function AuthLayout() {
  return (
    <FadeNavigationProvider>
      <Stack screenOptions={DEFAULT_STACK_SCREEN_OPTIONS} />
    </FadeNavigationProvider>
  );
}
