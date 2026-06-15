/**
 * Account Edit Page
 *
 * Route handler for editing the current user's account. Displays the AccountEditScreen
 * component which allows users to update their account information including:
 * name, username, email, description, and profile picture.
 *
 * Located at route: /account/edit
 * Handles navigation back to the account tab or previous screen.
 */
import React from "react";
import { useAuth } from "../../../contexts/AuthContext";
import { useFadeNavigation } from "../../../hooks/useFadeNavigation";
import { AccountEditScreen } from "../../../screens/account_edit";

export default function AccountEditPage() {
  const router = useFadeNavigation();
  const { user } = useAuth();

  const handleBack = () => {
    // Use router.back() to keep default back navigation behavior
    if (router.canGoBack()) {
      try {
        router.back();
      } catch {
        // If back() fails, fallback to profile tab
        console.log("⚠️ Back navigation failed, redirecting to account");
        if (user?.id) {
          router.replace("/(tabs)/profile");
        } else {
          router.replace("/(tabs)");
        }
      }
    } else {
      // No previous screen, redirect to profile tab
      if (user?.id) {
        router.replace("/(tabs)/profile");
      } else {
        router.replace("/(tabs)");
      }
    }
  };

  return <AccountEditScreen onBack={handleBack} />;
}
