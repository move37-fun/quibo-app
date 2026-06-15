/**
 * Help Desk Article Screen
 *
 * Displays a single help article (title + full description) when the user taps
 * an item on the Help screen. Content is resolved from translations using
 * sectionKey and itemIndex (shared hook useHelpArticle for DRY with web help).
 */
import React from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Appbar, Text, useTheme } from "react-native-paper";
import {
    SafeAreaView,
    useSafeAreaInsets,
} from "react-native-safe-area-context";
import { AppBar } from "../components/app_bars";
import { layout, spacing, typography } from "../constants/design";
import { useNavigationBarVisibility } from "../contexts/NavigationBarVisibilityContext";
import { useHelpArticle } from "../hooks/useHelpArticle";
import { useTranslation } from "../hooks/useTranslation";

export type { HelpSectionKey } from "../hooks/useHelpArticle";

export interface HelpDeskArticleScreenProps {
  /** Section key from help translations (e.g. "gettingStarted"). */
  sectionKey: string | undefined;
  /** Zero-based index of the item within the section. */
  itemIndex: number;
  /** Called when the user taps back. */
  onBack: () => void;
}

export function HelpDeskArticleScreen({
  sectionKey,
  itemIndex,
  onBack,
}: HelpDeskArticleScreenProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { translations } = useTranslation();
  const { setHidden: setNavigationBarHidden } = useNavigationBarVisibility();

  const article = useHelpArticle(sectionKey, itemIndex);

  React.useEffect(() => {
    setNavigationBarHidden(true);
    return () => setNavigationBarHidden(false);
  }, [setNavigationBarHidden]);

  // Invalid params: no article to show; back is the only valid action.
  if (!article) {
    return (
      <SafeAreaView
        edges={["left", "right", "bottom"]}
        style={[styles.container, { backgroundColor: theme.colors.background }]}
      >
        <AppBar mode="small" style={styles.appbarHeader}>
          <Appbar.BackAction
            onPress={onBack}
            color={theme.colors.onSurface}
            accessibilityLabel={translations.common.back}
          />
          <Appbar.Content
            title={translations.settings.helpDesk}
            color={theme.colors.onSurface}
          />
        </AppBar>
        <View style={styles.invalidWrap}>
          <Text
            variant="bodyLarge"
            style={{ color: theme.colors.onSurfaceVariant }}
          >
            {translations.help.noResults}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      edges={{
        left: "maximum",
        right: "maximum",
        bottom: "off",
        top: "off",
      }}
      style={[styles.container, { backgroundColor: theme.colors.background }]}
    >
      <AppBar mode="small" style={styles.appbarHeader}>
        <Appbar.BackAction
          onPress={onBack}
          color={theme.colors.onSurface}
          accessibilityLabel={translations.common.back}
        />
        <Appbar.Content
          title={article.sectionTitle}
          color={theme.colors.onSurface}
        />
      </AppBar>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingBottom: insets.bottom,
            paddingLeft: layout.contentHorizontalPaddingMin,
            paddingRight: layout.contentHorizontalPaddingMin,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <Text
          variant="headlineSmall"
          style={[styles.articleTitle, { color: theme.colors.onSurface }]}
        >
          {article.title}
        </Text>
        <Text
          variant="bodyLarge"
          style={[styles.articleBody, { color: theme.colors.onSurfaceVariant }]}
        >
          {article.description}
        </Text>
        {article.steps.length > 0 && (
          <View style={styles.stepsSection}>
            <Text
              variant="titleMedium"
              style={[styles.stepsTitle, { color: theme.colors.onSurface }]}
            >
              {translations.help.stepsTitle}
            </Text>
            {article.steps.map((step, index) => (
              <View key={index} style={styles.stepRow}>
                <Text
                  variant="bodyLarge"
                  style={[styles.stepNumber, { color: theme.colors.primary }]}
                >
                  {index + 1}.
                </Text>
                <Text
                  variant="bodyLarge"
                  style={[
                    styles.stepText,
                    { color: theme.colors.onSurfaceVariant },
                  ]}
                >
                  {step}
                </Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  appbarHeader: {},
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: layout.contentTopSpacing,
  },
  articleTitle: {
    ...typography.headlineSmall,
    marginBottom: spacing.md,
  },
  articleBody: {
    ...typography.bodyLarge,
  },
  stepsSection: {
    marginTop: spacing.lg,
  },
  stepsTitle: {
    ...typography.titleMedium,
    marginBottom: spacing.sm,
  },
  stepRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: spacing.sm,
    gap: spacing.xs,
  },
  stepNumber: {
    ...typography.bodyLarge,
    minWidth: 20,
  },
  stepText: {
    ...typography.bodyLarge,
    flex: 1,
  },
  invalidWrap: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: layout.contentHorizontalPaddingMin,
  },
});
