/**
 * Terms of Use Page
 *
 * Route handler for the Terms and Conditions screen. Accessible from Account tab →
 * Legal → Terms of Use.
 */
import React from "react";
import { useFadeNavigation } from "../../../hooks/useFadeNavigation";
import { TermsScreen } from "../../../screens/terms";

export default function AccountTermsPage() {
  const router = useFadeNavigation();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)/profile");
    }
  };

  return <TermsScreen onBack={handleBack} />;
}
