/**
 * Help Desk Article Page
 *
 * Route handler for a single help article. Located at route: /account/help/article
 * Params: sectionKey (e.g. "gettingStarted"), itemIndex (string, zero-based).
 */
import React from "react";
import { useLocalSearchParams } from "expo-router";
import { useFadeNavigation } from "../../../../hooks/useFadeNavigation";
import { HelpDeskArticleScreen } from "../../../../screens/help_article";

export default function AccountHelpArticlePage() {
  const router = useFadeNavigation();
  const { sectionKey, itemIndex } = useLocalSearchParams<{
    sectionKey: string;
    itemIndex: string;
  }>();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/account/help");
    }
  };

  const index = itemIndex != null ? parseInt(itemIndex, 10) : -1;
  const validIndex = Number.isFinite(index) && index >= 0 ? index : -1;

  return (
    <HelpDeskArticleScreen
      sectionKey={sectionKey}
      itemIndex={validIndex}
      onBack={handleBack}
    />
  );
}
