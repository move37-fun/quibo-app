/**
 * Landing Help Section page (web).
 * Lists all articles in one help section. Linked from "See all" on the help index.
 * Uses the same help content as the mobile app (translations.help).
 * Layout from (landing)/_layout provides LandingLayout on web.
 */
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Link, useLocalSearchParams } from "expo-router";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Link as LandingLink } from "../../../../components/links";
import { containerWidth, spacing, typography } from "../../../../constants/design";
import { useTheme } from "../../../../contexts/ThemeContext";
import {
  isHelpSectionKey,
  type HelpSectionKey,
} from "../../../../hooks/useHelpArticle";
import { useTranslation } from "../../../../hooks/useTranslation";

export default function HelpSectionPage() {
  const { themeColors } = useTheme();
  const { translations } = useTranslation();
  const { sectionKey: param } = useLocalSearchParams<{ sectionKey: string }>();
  const sectionKey = param ?? "";

  // Invalid or unknown section key: show no-results message and back link.
  if (!isHelpSectionKey(sectionKey)) {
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

  const section = translations.help[sectionKey as HelpSectionKey];
  const title = section?.title ?? sectionKey;
  const items = section?.items ?? [];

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
        style={[styles.sectionTitle, { color: themeColors.onBackground }]}
      >
        {title}
      </Text>
      <View style={styles.articleList} role="list">
        {items.map((item, index) => (
          <View key={index} style={styles.articleItem}>
            <LandingLink
              href={`/help/article?sectionKey=${encodeURIComponent(sectionKey)}&itemIndex=${index}`}
              variant="muted"
              style={styles.articleLink}
            >
              {item.title}
            </LandingLink>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    maxWidth: containerWidth.md,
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
  /** Section page title: same as feature/trust block title for consistency. */
  sectionTitle: {
    ...typography[typography.landing.featureTitle],
    marginBottom: spacing.lg,
  },
  articleList: {
    gap: spacing.sm,
  },
  articleItem: {},
  articleLink: {
    ...typography.bodyLarge,
  },
  noResults: {
    ...typography.bodyLarge,
    marginBottom: spacing.lg,
  },
});
