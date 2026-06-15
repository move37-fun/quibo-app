/**
 * Maintenance page content: centered message when a page/section is under maintenance.
 * Uses design tokens and theme; matches the Flowbite-style layout (icon, title, description, optional CTA).
 * Uses React Native Paper Button for consistency with the rest of the app (same as 404 page).
 * Can be shown for a full route (e.g. /maintenance) or embedded when a specific page is temporarily disabled.
 */
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React from "react";
import type { TextStyle, ViewStyle } from "react-native";
import { StyleSheet, Text, View } from "react-native";
import {
  containerWidth,
  iconSize,
  layout,
  spacing,
  typography,
} from "../../constants/design";
import { useTheme } from "../../contexts/ThemeContext";
import { useTranslation } from "../../hooks/useTranslation";
import { Button } from "../buttons";

/** Inner content max width (Tailwind max-w-screen-md ≈ 768px). */
const CONTENT_MAX_WIDTH = 672;

/** Vertical padding for section: matches other landing pages (navbar/content and content/footer spacing). */
const SECTION_PADDING_VERTICAL = spacing.xxl;

export function MaintenanceContent() {
  const router = useRouter();
  const { themeColors } = useTheme();
  const { translations } = useTranslation();

  return (
    <View
      style={[
        styles.section,
        {
          paddingVertical: SECTION_PADDING_VERTICAL,
          paddingHorizontal: layout.contentHorizontalPaddingMin,
        },
      ]}
    >
      <View style={styles.outer}>
        <View style={[styles.inner, { maxWidth: CONTENT_MAX_WIDTH }]}>
          <MaterialCommunityIcons
            name="wrench"
            size={iconSize.xl}
            color={themeColors.outline}
            style={styles.icon}
            accessibilityRole="image"
            accessibilityLabel={translations.common.maintenance}
          />
          <Text
            style={[styles.title, { color: themeColors.onSurface }]}
            accessibilityRole="header"
          >
            {translations.common.maintenance}
          </Text>
          <Text
            style={[
              styles.description,
              { color: themeColors.onSurfaceVariant },
            ]}
          >
            {translations.common.maintenanceDescription}
          </Text>
          <Button onPress={() => router.push("/")} style={styles.button}>
            {translations.common.backToHomepage}
          </Button>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    width: "100%",
    alignSelf: "center",
  } as ViewStyle,
  outer: {
    maxWidth: containerWidth.lg,
    width: "100%",
    alignSelf: "center",
    alignItems: "center",
  } as ViewStyle,
  inner: {
    width: "100%",
    alignItems: "center",
  } as ViewStyle,
  icon: {
    marginBottom: spacing.md,
  },
  /** Page title: uses landing CTA title (36px) for website consistency. */
  title: {
    ...typography[typography.landing.ctaTitle],
    marginBottom: spacing.md,
    textAlign: "center",
  } as TextStyle,
  description: {
    ...typography.bodyLarge,
    marginBottom: spacing.md,
    textAlign: "center",
  } as TextStyle,
  button: {
    marginTop: spacing.md,
  } as ViewStyle,
});
