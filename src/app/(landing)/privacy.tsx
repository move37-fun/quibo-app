/**
 * Public Privacy Policy route (landing).
 *
 * Serves the privacy policy at /privacy so it is accessible without signing in
 * (e.g. from the landing page footer or direct link). Layout from (landing)/_layout
 * provides LandingLayout on web.
 */
import React from "react";
import { useFadeNavigation } from "../../hooks/useFadeNavigation";
import { PrivacyScreen } from "../../screens/privacy";

export default function PublicPrivacyPage() {
  const router = useFadeNavigation();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/");
    }
  };

  return <PrivacyScreen onBack={handleBack} embedInLanding />;
}
