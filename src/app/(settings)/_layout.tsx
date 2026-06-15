/**
 * Settings route group layout (account, preferences).
 * Passthrough: renders active route only.
 * FadeNavigationProvider scoped here for account/preferences screens that use useFadeNavigation.
 */
import { Slot } from "expo-router";
import React from "react";
import { FadeNavigationProvider } from "../../contexts/FadeNavigationContext";

export default function SettingsLayout() {
  return (
    <FadeNavigationProvider>
      <Slot />
    </FadeNavigationProvider>
  );
}
