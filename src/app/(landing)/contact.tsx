/**
 * Contact page for the marketing site (web).
 * Flowbite-style section: heading, short copy, and support email (no form).
 * Tapping the email opens the device mail client via mailto:.
 * Layout from (landing)/_layout provides LandingLayout on web.
 */
import React from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import {
  containerWidth,
  layout,
  spacing,
  typography,
} from "../../constants/design";
import { useTheme } from "../../contexts/ThemeContext";
import { useTranslation } from "../../hooks/useTranslation";

/** Support contact; mailto: opens the user's default mail client. */
const SUPPORT_EMAIL = "hello@wandr.guide";

const CONTACT_INTRO =
  "Have a question, an idea, or ran into something unexpected?\nWe'd love to hear from you.\n\nWhether it's feedback on the beta, a business inquiry, or just a note from your latest walk — write to us at:";

export default function ContactPage() {
  const { themeColors } = useTheme();
  const { translations } = useTranslation();

  const handleEmailPress = () => {
    Linking.openURL(`mailto:${SUPPORT_EMAIL}`);
  };

  return (
    <>
      {/* Flowbite-style section: full-width background, centered narrow content */}
      <View
        style={[styles.section, { backgroundColor: themeColors.background }]}
      >
        <View style={styles.inner}>
          <Text
            style={[styles.title, { color: themeColors.onBackground }]}
            accessibilityRole="header"
          >
            Get in touch
          </Text>
          <Text style={[styles.intro, { color: themeColors.onSurfaceVariant }]}>
            {CONTACT_INTRO}
          </Text>
          <Pressable
            onPress={handleEmailPress}
            accessibilityRole="link"
            accessibilityLabel={translations.common.emailUsAt.replace(
              "{email}",
              SUPPORT_EMAIL,
            )}
            style={({ pressed }) => [
              styles.emailWrap,
              pressed && styles.emailWrapPressed,
            ]}
          >
            <Text style={[styles.email, { color: themeColors.primary }]}>
              {SUPPORT_EMAIL}
            </Text>
          </Pressable>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  section: {
    width: "100%",
    paddingVertical: spacing.xxl,
    paddingHorizontal: layout.contentHorizontalPaddingMin,
    alignItems: "center",
  },
  inner: {
    maxWidth: containerWidth.sm,
    width: "100%",
    alignItems: "center",
  },
  /** Page title: uses landing CTA title (36px) for website consistency. */
  title: {
    ...typography[typography.landing.ctaTitle],
    textAlign: "center",
    marginBottom: spacing.md,
  },
  intro: {
    ...typography.bodyLarge,
    textAlign: "center",
    marginBottom: spacing.xl,
  },
  emailWrap: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  emailWrapPressed: {
    opacity: 0.7,
  },
  email: {
    ...typography.titleLarge,
  },
});
