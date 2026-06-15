/**
 * Delete Account Page
 *
 * Route handler for the Delete Account screen. Reached from Preferences → Delete account.
 * Allows signed-in users to read about permanent deletion and confirm to delete their account.
 */
import React from "react";
import { useFadeNavigation } from "../../../hooks/useFadeNavigation";
import { DeleteAccountScreen } from "../../../screens/delete_account";

export default function AccountDeleteAccountPage() {
  const router = useFadeNavigation();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)/profile");
    }
  };

  return <DeleteAccountScreen onBack={handleBack} />;
}
