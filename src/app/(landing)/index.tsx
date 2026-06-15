/**
 * Root index page (landing vs app entry).
 *
 * On web: renders the marketing landing (hero, features, get-app CTA); layout from (landing)/_layout provides LandingLayout.
 * On native: redirects to the tabbed app so users go straight to Home, not the marketing site.
 */
import { LandingHomeContent } from "../../components/landing/LandingHomeContent";
import { Redirect } from "expo-router";
import React from "react";
import { Platform } from "react-native";

export default function Index() {
  if (Platform.OS === "web") {
    return <LandingHomeContent />;
  }
  return <Redirect href="/(tabs)" />;
}
