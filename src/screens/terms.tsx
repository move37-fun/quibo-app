/**
 * Terms and Conditions Screen
 *
 * Full-screen view of the app's terms of use. Reached from /terms or
 * Account → Legal → Terms of Use. Content is scrollable; Privacy section
 * includes a link to the Privacy Policy.
 */
import React, { useEffect } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text as RNText,
  View,
} from "react-native";
import { Appbar, Text, useTheme } from "react-native-paper";
import { useRouter } from "expo-router";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { AppBar } from "../components/app_bars";
import { layout, spacing, typography } from "../constants/design";
import { useNavigationBarVisibility } from "../contexts/NavigationBarVisibilityContext";
import { useTranslation } from "../hooks/useTranslation";

/** One section of the terms: heading, body, and optional inline link (e.g. Privacy Policy). */
type TermsSection = {
  heading: string;
  body: string;
  link?: { label: string; url: string };
};

interface TermsScreenProps {
  /** Called when the user taps back. */
  onBack: () => void;
  /** When true, used on landing pages: no app bar, landing typography and layout. */
  embedInLanding?: boolean;
}

/**
 * Builds the list of terms sections for the current locale.
 * Section 8 (Privacy) includes a link to the Privacy Policy.
 */
function getTermsSections(t: {
  lastUpdated: string;
  acceptance: string;
  acceptanceBody: string;
  descriptionOfService: string;
  descriptionOfServiceBody: string;
  eligibility: string;
  eligibilityBody: string;
  accounts: string;
  accountsBody: string;
  acceptableUse: string;
  acceptableUseBody: string;
  userContent: string;
  userContentBody: string;
  intellectualProperty: string;
  intellectualPropertyBody: string;
  privacy: string;
  privacyBody: string;
  privacyLinkLabel: string;
  safetyDisclaimer: string;
  safetyDisclaimerBody: string;
  disclaimers: string;
  disclaimersBody: string;
  limitationOfLiability: string;
  limitationOfLiabilityBody: string;
  termination: string;
  terminationBody: string;
  governingLaw: string;
  governingLawBody: string;
  contact: string;
  contactBody: string;
}): TermsSection[] {
  return [
    { heading: t.acceptance, body: t.acceptanceBody },
    { heading: t.descriptionOfService, body: t.descriptionOfServiceBody },
    { heading: t.eligibility, body: t.eligibilityBody },
    { heading: t.accounts, body: t.accountsBody },
    { heading: t.acceptableUse, body: t.acceptableUseBody },
    { heading: t.userContent, body: t.userContentBody },
    { heading: t.intellectualProperty, body: t.intellectualPropertyBody },
    {
      heading: t.privacy,
      body: t.privacyBody,
      link: { label: t.privacyLinkLabel, url: "/privacy" },
    },
    { heading: t.safetyDisclaimer, body: t.safetyDisclaimerBody },
    { heading: t.disclaimers, body: t.disclaimersBody },
    { heading: t.limitationOfLiability, body: t.limitationOfLiabilityBody },
    { heading: t.termination, body: t.terminationBody },
    { heading: t.governingLaw, body: t.governingLawBody },
    { heading: t.contact, body: t.contactBody },
  ];
}

/** Renders section body; if section has a link, splits body by link label and renders the label as a pressable link. */
function SectionBody({
  section,
  onSurfaceVariant,
  linkColor,
  onPressLink,
}: {
  section: TermsSection;
  onSurfaceVariant: string;
  linkColor: string;
  onPressLink: (url: string) => void;
}) {
  if (!section.link) {
    return (
      <Text
        variant="bodyLarge"
        style={[styles.sectionBody, { color: onSurfaceVariant }]}
      >
        {section.body}
      </Text>
    );
  }
  const { label, url } = section.link;
  const parts = section.body.split(label);
  if (parts.length !== 2) {
    return (
      <Text
        variant="bodyLarge"
        style={[styles.sectionBody, { color: onSurfaceVariant }]}
      >
        {section.body}
      </Text>
    );
  }
  return (
    <RNText style={[styles.sectionBody, { color: onSurfaceVariant }]}>
      {parts[0]}
      <Pressable
        onPress={() => onPressLink(url)}
        accessibilityRole="link"
        accessibilityLabel={label}
      >
        <RNText style={[styles.sectionBody, { color: linkColor }]}>
          {label}
        </RNText>
      </Pressable>
      {parts[1]}
    </RNText>
  );
}

export function TermsScreen({ onBack, embedInLanding = false }: TermsScreenProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { translations } = useTranslation();
  const { setHidden: setNavigationBarHidden } = useNavigationBarVisibility();

  useEffect(() => {
    setNavigationBarHidden(true);
    return () => setNavigationBarHidden(false);
  }, [setNavigationBarHidden]);

  const t = translations.terms;
  const sections = getTermsSections(t);

  const scrollContent = (
    <>
      <Text
        variant="bodyMedium"
        style={[styles.lastUpdated, { color: theme.colors.onSurfaceVariant }]}
      >
        {t.lastUpdated}
      </Text>
      {sections.map((section, index) => (
        <View key={index} style={styles.section}>
          <Text
            variant="titleMedium"
            style={[
              embedInLanding ? styles.landingSectionHeading : styles.sectionHeading,
              { color: theme.colors.onSurface },
            ]}
          >
            {section.heading}
          </Text>
          <SectionBody
            section={section}
            onSurfaceVariant={theme.colors.onSurfaceVariant}
            linkColor={theme.colors.primary}
            onPressLink={(url) => router.push(url as any)}
          />
        </View>
      ))}
    </>
  );

  if (embedInLanding) {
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
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={[
            styles.landingScrollContent,
            { paddingBottom: insets.bottom },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View style={[styles.articleSection, { backgroundColor: theme.colors.background }]}>
            <View style={styles.articleInner}>
              <View style={styles.articleContent}>
                <Text
                  style={[
                    styles.landingTitle,
                    {
                      color: theme.colors.onBackground,
                      marginBottom: spacing.md,
                    },
                  ]}
                  accessibilityRole="header"
                >
                  {translations.settings.termsOfUse}
                </Text>
                {scrollContent}
              </View>
            </View>
          </View>
        </ScrollView>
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
          title={translations.settings.termsOfUse}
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
        {scrollContent}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Max width for landing legal pages (match About article column). */
const LANDING_ARTICLE_MAX_WIDTH = 672;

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
  lastUpdated: {
    ...typography.bodyMedium,
    marginBottom: spacing.lg,
  },
  section: {
    marginBottom: spacing.lg,
  },
  sectionHeading: {
    ...typography.titleMedium,
    marginBottom: spacing.sm,
  },
  sectionBody: {
    ...typography.bodyLarge,
  },
  // Landing layout and typography (embedInLanding)
  articleSection: {
    width: "100%",
    paddingVertical: spacing.xxl,
    paddingHorizontal: layout.contentHorizontalPaddingMin,
    alignItems: "center",
  },
  articleInner: {
    maxWidth: LANDING_ARTICLE_MAX_WIDTH,
    width: "100%",
    alignSelf: "center",
  },
  articleContent: {
    width: "100%",
  },
  landingTitle: {
    ...typography[typography.landing.ctaTitle],
    textAlign: "left",
  },
  landingSectionHeading: {
    ...typography.titleMedium,
    marginBottom: spacing.sm,
  },
  landingScrollContent: {
    paddingTop: spacing.none,
    paddingLeft: layout.contentHorizontalPaddingMin,
    paddingRight: layout.contentHorizontalPaddingMin,
  },
});
