/**
 * Landing route group layout.
 * On web: wraps all landing pages in LandingLayout (navbar + footer).
 * On native: renders only the active route (no navbar/footer) so in-app links to /about etc. work.
 * FadeNavigationProvider scoped here for landing screens that use useFadeNavigation (e.g. terms, privacy).
 */
import { Slot } from "expo-router";
import React from "react";
import { Platform } from "react-native";
import { LandingLayout } from "../../components/landing/LandingLayout";
import { FadeNavigationProvider } from "../../contexts/FadeNavigationContext";

export default function LandingLayoutWrapper() {
  const content = (
    <FadeNavigationProvider>
      <Slot />
    </FadeNavigationProvider>
  );
  if (Platform.OS === "web") {
    return <LandingLayout>{content}</LandingLayout>;
  }
  return content;
}
