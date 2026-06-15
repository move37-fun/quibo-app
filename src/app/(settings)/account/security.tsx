/**
 * Security Page
 *
 * Route handler for the Security screen. Allows signed-in users to change their password.
 * When opened with ?recovery=1 (e.g. from reset-password email link), shows set-new-password
 * form only (new password + confirm).
 * Located at route: /account/security
 */
import React from "react";
import { useLocalSearchParams } from "expo-router";
import { useFadeNavigation } from "../../../hooks/useFadeNavigation";
import { SecurityScreen } from "../../../screens/security";

export default function AccountSecurityPage() {
  const router = useFadeNavigation();
  const { recovery } = useLocalSearchParams<{ recovery?: string }>();

  /** Back: use history when available (e.g. from Account tab); otherwise land on profile to avoid empty stack (e.g. opened via reset-password deep link). */
  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)/profile");
    }
  };

  return (
    <SecurityScreen
      onBack={handleBack}
      recoveryMode={recovery === "1"}
    />
  );
}
