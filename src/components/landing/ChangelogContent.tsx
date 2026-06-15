/**
 * Changelog page content: vertical timeline designed with M3 tokens and theme.
 * Timeline uses a row-based layout (track column + content) so the line and dot
 * align reliably. "Learn more" uses React Native Paper Button for consistency
 * with Maintenance and 404 pages.
 * Entries are sourced from src/lib/release-notes (omitted or true `showOnWeb`; false = web-hidden).
 */
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React from "react";
import type { TextStyle, ViewStyle } from "react-native";
import { Linking, StyleSheet, Text, View } from "react-native";
import { iconSize, layout, spacing, typography } from "../../constants/design";
import { useTheme } from "../../contexts/ThemeContext";
import { getReleaseNotesForWeb } from "../../lib/release-notes";
import { Button } from "../buttons";

/** Dot size for timeline (M3-style emphasis element); 12 = spacing.sm + spacing.xs. */
const TIMELINE_DOT_SIZE = spacing.sm + spacing.xs;
/** Track margin: pull track left so dot center sits on the line (x=0). */
const TIMELINE_TRACK_MARGIN_LEFT = -TIMELINE_DOT_SIZE / 2;

export function ChangelogContent() {
  const { themeColors } = useTheme();
  const entries = getReleaseNotesForWeb();

  return (
    <View style={styles.wrapper}>
      <Text
        style={[styles.pageTitle, { color: themeColors.onSurface }]}
        accessibilityRole="header"
      >
        Changelog
      </Text>
      {/* Timeline: vertical line at left; each item is a row [track + content]. */}
      <View
        style={[
          styles.timeline,
          {
            borderLeftColor: themeColors.outlineVariant,
          },
        ]}
      >
        {entries.map((entry, index) => (
          <View
            key={`${entry.date}-${entry.title}`}
            style={[
              styles.itemRow,
              index < entries.length - 1 && styles.itemRowNotLast,
            ]}
          >
            {/* Track: dot centered on the line; border matches page background so the line doesn't touch the fill. */}
            <View style={styles.track}>
              <View
                style={[
                  styles.dot,
                  {
                    backgroundColor: themeColors.surfaceContainerHigh,
                    borderColor: themeColors.background,
                  },
                ]}
              />
            </View>
            <View style={styles.itemContent}>
              <Text
                style={[styles.date, { color: themeColors.onSurfaceVariant }]}
              >
                {entry.date}
              </Text>
              <Text
                style={[styles.title, { color: themeColors.onSurface }]}
                accessibilityRole="header"
              >
                {entry.title}
              </Text>
              {/* Newlines in description render as line breaks; use for bullet-style release copy. */}
              <Text
                style={[
                  styles.description,
                  { color: themeColors.onSurfaceVariant },
                ]}
              >
                {entry.description}
              </Text>
              {entry.learnMoreHref != null && (
                <LearnMoreButton href={entry.learnMoreHref} />
              )}
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

/** "Learn more" CTA: Paper Button (outlined) for M3 consistency; internal route or external URL. */
function LearnMoreButton({ href }: { href: string }) {
  const router = useRouter();
  const isExternal = href.startsWith("http://") || href.startsWith("https://");

  // External URLs open in browser; internal paths use Expo Router push.
  const handlePress = () => {
    if (isExternal) Linking.openURL(href);
    else router.push(href as any);
  };

  return (
    <Button
      variant="outlined"
      onPress={handlePress}
      style={styles.learnMoreButton}
      contentStyle={styles.learnMoreButtonContent}
      icon={() => (
        <MaterialCommunityIcons
          name="arrow-right"
          size={iconSize.sm}
          color={undefined}
          style={styles.learnMoreIcon}
        />
      )}
    >
      Learn more
    </Button>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    gap: spacing.lg,
  } as ViewStyle,
  /** Page title: uses landing CTA title (36px) for website consistency. */
  pageTitle: {
    ...typography[typography.landing.ctaTitle],
    marginBottom: spacing.sm,
  } as TextStyle,
  timeline: {
    borderLeftWidth: layout.hairlineWidth,
    overflow: "visible",
  } as ViewStyle,
  itemRow: {
    flexDirection: "row",
    overflow: "visible",
  } as ViewStyle,
  // Extra spacing between timeline entries (skip on last item).
  itemRowNotLast: {
    marginBottom: spacing.xxl,
  } as ViewStyle,
  /* Track: width = dot; negative margin centers the dot on the timeline line. */
  track: {
    width: TIMELINE_DOT_SIZE,
    marginLeft: TIMELINE_TRACK_MARGIN_LEFT,
    alignItems: "center",
    // Align dot vertically with first line of item content (date label).
    paddingTop: spacing.sm - layout.listSegmentGap,
  } as ViewStyle,
  dot: {
    width: TIMELINE_DOT_SIZE,
    height: TIMELINE_DOT_SIZE,
    borderRadius: TIMELINE_DOT_SIZE / 2,
    borderWidth: layout.hairlineWidth,
  } as ViewStyle,
  itemContent: {
    flex: 1,
    paddingLeft: spacing.md,
    gap: spacing.xs,
  } as ViewStyle,
  date: {
    ...typography.bodySmall,
    lineHeight: typography.bodyMedium.lineHeight,
  } as TextStyle,
  title: {
    ...typography.titleMedium,
    marginTop: spacing.xs,
    marginBottom: spacing.xs,
  } as TextStyle,
  description: {
    ...typography.bodyLarge,
    marginBottom: spacing.md,
  } as TextStyle,
  learnMoreButton: {
    alignSelf: "flex-start",
  } as ViewStyle,
  // Row-reverse so the icon appears to the right of "Learn more" with our icon prop.
  learnMoreButtonContent: {
    flexDirection: "row-reverse",
  } as ViewStyle,
  learnMoreIcon: {
    marginLeft: spacing.sm,
  },
});
