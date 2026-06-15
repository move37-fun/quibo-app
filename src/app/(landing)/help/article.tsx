/**
 * Landing Help Article page (web).
 * Displays a single help article; content comes from the same translations.help
 * as the mobile app (useHelpArticle hook for DRY).
 * Layout from (landing)/_layout provides LandingLayout on web.
 */
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Link, useLocalSearchParams } from "expo-router";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { spacing, typography } from "../../../constants/design";
import { useTheme } from "../../../contexts/ThemeContext";
import { useHelpArticle } from "../../../hooks/useHelpArticle";
import { useTranslation } from "../../../hooks/useTranslation";

export default function HelpArticlePage() {
  const { themeColors } = useTheme();
  const { translations } = useTranslation();
  const { sectionKey, itemIndex } = useLocalSearchParams<{
    sectionKey: string;
    itemIndex: string;
  }>();
  // Parse itemIndex from query; invalid or missing yields -1 so useHelpArticle returns null.
  const index =
    itemIndex != null && /^\d+$/.test(itemIndex)
      ? parseInt(itemIndex, 10)
      : -1;
  const article = useHelpArticle(sectionKey, index);

  if (!article) {
    // Invalid sectionKey/itemIndex or missing article: show no-results message and back link.
    return (
      <View style={styles.content}>
        <Text
          style={[
            styles.noResults,
            { color: themeColors.onSurfaceVariant },
          ]}
        >
          {translations.help.noResults}
        </Text>
        <View style={styles.backRow}>
          <Link href="/help" asChild>
            <Pressable
              style={styles.backTouchable}
              accessibilityRole="link"
            >
              <MaterialCommunityIcons
                name="arrow-left"
                size={20}
                color={themeColors.primary}
                style={styles.backIcon}
              />
              <Text style={[styles.backText, { color: themeColors.primary }]}>
                {translations.common.back}
              </Text>
            </Pressable>
          </Link>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.content}>
      <View style={styles.backRow}>
        <Link href="/help" asChild>
          <Pressable
            style={styles.backTouchable}
            accessibilityRole="link"
            accessibilityLabel={translations.common.back}
          >
            <MaterialCommunityIcons
              name="arrow-left"
              size={20}
              color={themeColors.primary}
              style={styles.backIcon}
            />
            <Text style={[styles.backText, { color: themeColors.primary }]}>
              {translations.common.back}
            </Text>
          </Pressable>
        </Link>
      </View>

      <Text
        style={[styles.sectionLabel, { color: themeColors.onSurfaceVariant }]}
      >
        {article.sectionTitle}
      </Text>
      <Text
        style={[styles.title, { color: themeColors.onBackground }]}
      >
        {article.title}
      </Text>
      <Text
        style={[styles.description, { color: themeColors.onSurfaceVariant }]}
      >
        {article.description}
      </Text>

      {article.steps.length > 0 && (
        <View style={styles.stepsSection}>
          <Text
            style={[
              styles.stepsTitle,
              { color: themeColors.onBackground },
            ]}
          >
            {translations.help.stepsTitle}
          </Text>
          {article.steps.map((step, i) => (
            <View key={i} style={styles.stepRow}>
              <Text
                style={[
                  styles.stepNumber,
                  { color: themeColors.primary },
                ]}
              >
                {i + 1}.
              </Text>
              <Text
                style={[
                  styles.stepText,
                  { color: themeColors.onSurfaceVariant },
                ]}
              >
                {step}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    maxWidth: 720,
    alignSelf: "center",
    width: "100%",
    paddingTop: spacing.xxl,
    paddingBottom: spacing.xxxl,
  },
  backRow: {
    marginBottom: spacing.lg,
  },
  backTouchable: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
  },
  backIcon: {
    marginRight: spacing.xs,
  },
  backText: {
    ...typography.labelLarge,
  },
  sectionLabel: {
    ...typography.labelMedium,
    marginBottom: spacing.xs,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  /** Article title: same scale as feature title at sm (24px bold) for readability. */
  title: {
    ...typography[typography.landing.featureTitle],
    ...typography[typography.landing.featureTitleSm],
    marginBottom: spacing.md,
  },
  description: {
    ...typography.bodyLarge,
    marginBottom: spacing.lg,
  },
  stepsSection: {
    marginTop: spacing.md,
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
    minWidth: 24,
  },
  stepText: {
    ...typography.bodyLarge,
    flex: 1,
  },
  noResults: {
    ...typography.bodyLarge,
    marginBottom: spacing.lg,
  },
});
