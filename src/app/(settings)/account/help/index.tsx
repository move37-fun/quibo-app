/**
 * Help Desk Page
 *
 * Route handler for the in-app Help screen. Located at route: /account/help
 * Accessed from Account tab → General → Help Desk.
 */
import React from "react";
import { useFadeNavigation } from "../../../../hooks/useFadeNavigation";
import { HelpScreen } from "../../../../screens/help";

export default function AccountHelpPage() {
  const router = useFadeNavigation();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)/profile");
    }
  };

  const handleArticlePress = (sectionKey: string, itemIndex: number) => {
    router.push({
      pathname: "/account/help/article",
      params: { sectionKey, itemIndex: String(itemIndex) },
    });
  };

  return (
    <HelpScreen onBack={handleBack} onArticlePress={handleArticlePress} />
  );
}
