/**
 * Privacy Policy Page
 *
 * Route handler for the Privacy Policy screen. Accessible from Account tab →
 * Legal → Privacy Policy.
 */
import React from "react";
import { useFadeNavigation } from "../../../hooks/useFadeNavigation";
import { PrivacyScreen } from "../../../screens/privacy";

export default function AccountPrivacyPage() {
  const router = useFadeNavigation();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)/profile");
    }
  };

  return <PrivacyScreen onBack={handleBack} />;
}
