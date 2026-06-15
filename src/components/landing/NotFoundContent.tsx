/**
 * 404 page content: centered "Something's missing" message and Back to Homepage CTA.
 * Uses design tokens and theme; matches the Flowbite-style 404 layout (large 404, title, description, primary button).
 * Uses React Native Paper Button for consistency with the rest of the app.
 */
import { useRouter } from "expo-router";
import React from "react";
import type { TextStyle, ViewStyle } from "react-native";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import {
    containerWidth,
    layout,
    spacing,
    typography,
} from "../../constants/design";
import { useTheme } from "../../contexts/ThemeContext";
import { Button } from "../buttons";

/** Inner content max width (Tailwind max-w-screen-sm ≈ 640px). */
const CONTENT_MAX_WIDTH = 600;

/** Responsive vertical padding: larger on wide viewports (py-8 base, py-16 on sm+). */
function getSectionPaddingVertical(width: number): number {
  return width >= containerWidth.sm ? spacing.xxxl : spacing.xl;
}

/** Responsive 404 code size: 72 on small, 96 on sm+ (Flowbite text-7xl lg:text-9xl). */
function getCodeFontSize(width: number): number {
  return width >= containerWidth.sm ? 96 : 72;
}

export function NotFoundContent() {
  const router = useRouter();
  const { themeColors } = useTheme();
  const { width } = useWindowDimensions();
  const sectionPaddingVertical = getSectionPaddingVertical(width);
  const codeFontSize = getCodeFontSize(width);

  return (
    <View
      style={[
        styles.section,
        {
          paddingVertical: sectionPaddingVertical,
          paddingHorizontal: layout.contentHorizontalPaddingMin,
        },
      ]}
    >
      <View style={styles.outer}>
        <View style={[styles.inner, { maxWidth: CONTENT_MAX_WIDTH }]}>
          <Text
            style={[
              styles.code,
              {
                color: themeColors.primary,
                fontSize: codeFontSize,
                lineHeight: codeFontSize + 8,
              },
            ]}
            accessibilityRole="text"
          >
            404
          </Text>
          <Text
            style={[styles.title, { color: themeColors.onSurface }]}
            accessibilityRole="header"
          >
            Something&apos;s missing.
          </Text>
          <Text
            style={[
              styles.description,
              { color: themeColors.onSurfaceVariant },
            ]}
          >
            Sorry, we can&apos;t find that page. You&apos;ll find lots to
            explore on the home page.
          </Text>
          <Button onPress={() => router.push("/")} style={styles.button}>
            Back to Homepage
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
  code: {
    ...typography.displayLargeExtraBold,
    marginBottom: spacing.md,
  } as TextStyle,
  /** Page title: uses landing CTA title (36px) for website consistency. */
  title: {
    ...typography[typography.landing.ctaTitle],
    marginBottom: spacing.md,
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
