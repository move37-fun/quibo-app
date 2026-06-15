/**
 * Public Terms of Use route (landing).
 *
 * Serves the terms of use at /terms so they are accessible without signing in
 * (e.g. from the landing page footer or direct link). Layout from (landing)/_layout
 * provides LandingLayout on web.
 */
import React from "react";
import { useFadeNavigation } from "../../hooks/useFadeNavigation";
import { TermsScreen } from "../../screens/terms";

export default function PublicTermsPage() {
  const router = useFadeNavigation();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/");
    }
  };

  return <TermsScreen onBack={handleBack} embedInLanding />;
}
