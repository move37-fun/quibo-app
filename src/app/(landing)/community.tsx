/**
 * Community page for the marketing site (web).
 * Introduces Wandr's community and lists places to connect (Discord, BlueSky, etc.).
 * Layout and copy inspired by Flowbite-style community pages.
 * Layout from (landing)/_layout provides LandingLayout on web.
 */
import {
  borderRadius,
  containerWidth,
  iconSize,
  layout,
  spacing,
  typography,
} from "../../constants/design";
import { SOCIAL_URLS } from "../../constants/social";
import { Link } from "../../components/links";
import { BlueSkyIcon } from "../../components/icons/BlueSkyIcon";
import { DiscordIcon } from "../../components/icons/DiscordIcon";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTheme } from "../../contexts/ThemeContext";

interface CommunityChannel {
  label: string;
  href: string;
  description: string;
  kind: "bluesky" | "discord";
}

/** Community channels shown on the community page. */
const COMMUNITY_CHANNELS: CommunityChannel[] = [
  {
    label: "Discord",
    href: SOCIAL_URLS.discord,
    description: "Chat with other guide creators and get quick answers.",
    kind: "discord",
  },
  {
    label: "BlueSky",
    href: SOCIAL_URLS.bluesky,
    description: "Follow product updates, new features, and community highlights.",
    kind: "bluesky",
  },
];

const COMMUNITY_INTRO =
  "We're building a community around Wandr—a place for guide creators, travelers, and explorers to share tips, routes, and ideas.";

export default function CommunityPage() {
  const { themeColors } = useTheme();

  return (
    <View
      style={[
        styles.section,
        { backgroundColor: themeColors.background },
      ]}
    >
      <View style={styles.inner}>
        <Text
          style={[styles.title, { color: themeColors.onBackground }]}
          accessibilityRole="header"
        >
          Community
        </Text>
        <Text
          style={[styles.intro, { color: themeColors.onSurfaceVariant }]}
        >
          {COMMUNITY_INTRO}
        </Text>

        {/* Where to find us: list of channels with icon + label + description + link */}
        <Text
          style={[
            styles.sectionTitle,
            { color: themeColors.onBackground },
          ]}
        >
          Where to find us
        </Text>
        <View style={styles.channelList}>
          {COMMUNITY_CHANNELS.map(({ label, href, description, kind }) => (
            <View
              key={label}
              style={[
                styles.channelCard,
                { backgroundColor: themeColors.surfaceContainer },
              ]}
            >
              <View
                style={[
                  styles.channelIconWrap,
                  { backgroundColor: themeColors.surfaceContainerHigh },
                ]}
              >
                {kind === "bluesky" ? (
                  <BlueSkyIcon size={iconSize.lg} color={themeColors.primary} />
                ) : (
                  <DiscordIcon size={iconSize.lg} color={themeColors.primary} />
                )}
              </View>
              <View style={styles.channelText}>
                <Text
                  style={[
                    styles.channelLabel,
                    { color: themeColors.onSurface },
                  ]}
                >
                  {label}
                </Text>
                <Text
                  style={[
                    styles.channelDescription,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  {description}
                </Text>
                {href !== "#" && (
                  <Link href={href} variant="primary" style={styles.channelLink}>
                    Join {label}
                  </Link>
                )}
              </View>
            </View>
          ))}
        </View>
      </View>
    </View>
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
    marginBottom: spacing.xxl,
  },
  /** Section heading (e.g. Where to find us): same as trust block title (text-xl font-bold). */
  sectionTitle: {
    ...typography[typography.landing.featureTitle],
    marginBottom: spacing.md,
  },
  channelList: {
    gap: spacing.lg,
    marginBottom: spacing.xxl,
  },
  channelCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    padding: spacing.lg,
    borderRadius: borderRadius.md,
    gap: spacing.md,
  },
  channelIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  channelText: {
    flex: 1,
    minWidth: 0,
  },
  channelLabel: {
    ...typography.titleMedium,
    marginBottom: spacing.xs,
  },
  channelDescription: {
    ...typography.bodyMedium,
    marginBottom: spacing.sm,
  },
  channelLink: {
    marginTop: spacing.xs,
  },
});
