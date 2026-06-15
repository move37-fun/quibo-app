/**
 * Privacy Policy Screen
 *
 * Full-screen view of the app's privacy policy. Reached from Account → Legal →
 * Privacy Policy. Content is scrollable; layout and tokens match Help and
 * Security screens.
 */
import React, { useEffect } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Appbar, Text, useTheme } from "react-native-paper";
import {
    SafeAreaView,
    useSafeAreaInsets,
} from "react-native-safe-area-context";
import { AppBar } from "../components/app_bars";
import { layout, spacing, typography } from "../constants/design";
import { useNavigationBarVisibility } from "../contexts/NavigationBarVisibilityContext";
import { useTranslation } from "../hooks/useTranslation";

/** One section of the privacy policy: heading + body text. */
type PolicySection = { heading: string; body: string };

interface PrivacyScreenProps {
  /** Called when the user taps back. */
  onBack: () => void;
  /** When true, used on landing pages: no app bar, landing typography and layout. */
  embedInLanding?: boolean;
}

/**
 * Builds the list of policy sections for the current locale.
 * Sections: Overview, Information We Collect, How We Use, Location, Data We Do NOT Collect,
 * Third-Party Services, Data Retention, Your Rights (GDPR), Changes, Contact.
 */
function getPolicySections(t: {
  lastUpdated: string;
  overview: string;
  overviewBody: string;
  informationWeCollect: string;
  informationWeCollectBody: string;
  howWeUse: string;
  howWeUseBody: string;
  location: string;
  locationBody: string;
  dataWeDoNotCollect: string;
  dataWeDoNotCollectBody: string;
  thirdParties: string;
  thirdPartiesBody: string;
  retention: string;
  retentionBody: string;
  yourRights: string;
  yourRightsBody: string;
  changes: string;
  changesBody: string;
  contact: string;
  contactBody: string;
}): PolicySection[] {
  return [
    { heading: t.overview, body: t.overviewBody },
    { heading: t.informationWeCollect, body: t.informationWeCollectBody },
    { heading: t.howWeUse, body: t.howWeUseBody },
    { heading: t.location, body: t.locationBody },
    { heading: t.dataWeDoNotCollect, body: t.dataWeDoNotCollectBody },
    { heading: t.thirdParties, body: t.thirdPartiesBody },
    { heading: t.retention, body: t.retentionBody },
    { heading: t.yourRights, body: t.yourRightsBody },
    { heading: t.changes, body: t.changesBody },
    { heading: t.contact, body: t.contactBody },
  ];
}

export function PrivacyScreen({ onBack, embedInLanding = false }: PrivacyScreenProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { translations } = useTranslation();
  const { setHidden: setNavigationBarHidden } = useNavigationBarVisibility();

  useEffect(() => {
    setNavigationBarHidden(true);
    return () => setNavigationBarHidden(false);
  }, [setNavigationBarHidden]);

  const t = translations.privacy;
  const sections = getPolicySections(t);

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
          <Text
            variant="bodyLarge"
            style={[
              styles.sectionBody,
              { color: theme.colors.onSurfaceVariant },
            ]}
          >
            {section.body}
          </Text>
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
                  {translations.settings.privacyPolicy}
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
          title={translations.settings.privacyPolicy}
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
