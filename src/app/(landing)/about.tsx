/**
 * About page for the marketing site (web).
 * Flowbite-typography-style article layout: narrow centered column (max-w-2xl),
 * left-aligned text, responsive type sizes (format-sm / base / lg).
 * Layout from (landing)/_layout provides LandingLayout on web.
 */
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { isWidthAtLeast, layout, spacing, typography } from "../../constants/design";
import { useTheme } from "../../contexts/ThemeContext";
import { useWindowSizeClass } from "../../hooks/useWindowSizeClass";

/** Max width for the article column (Flowbite max-w-2xl = 672px). Keeps line length readable. */
const ARTICLE_MAX_WIDTH = 672;

export default function AboutPage() {
  const { themeColors } = useTheme();
  const { width: widthClass } = useWindowSizeClass();
  const isSm = isWidthAtLeast(widthClass, "medium");

  // Flowbite format-sm / format-base / format-lg: smaller body on narrow screens.
  const articleStyles = React.useMemo(
    () => ({
      title: styles.title,
      titleMargin: spacing.md,
      lead: styles.lead,
      body: isSm ? styles.body : styles.bodySm,
      subhead: styles.subhead,
      listItem: isSm ? styles.listItem : styles.listItemSm,
    }),
    [isSm],
  );

  return (
    <>
      {/* Main article block: narrow centered column (Flowbite max-w-2xl, format sizing). */}
      <View
        style={[
          styles.articleSection,
          { backgroundColor: themeColors.background },
        ]}
      >
        <View style={styles.articleInner}>
          <View style={styles.articleContent}>
            <Text
              style={[
                articleStyles.title,
                {
                  color: themeColors.onBackground,
                  marginBottom: articleStyles.titleMargin,
                },
              ]}
              accessibilityRole="header"
            >
              About Wandr
            </Text>

            <Text
              style={[
                articleStyles.subhead,
                { color: themeColors.onBackground },
              ]}
            >
              Wandr was born from a simple frustration: visiting a new city
              shouldn{"'"}t feel like following instructions.
            </Text>

            <Text
              style={[
                articleStyles.body,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              I{"'"}m a solo developer who loves traveling and living abroad. The
              idea first came to me in 2022 while wandering through Buenos Aires
              with a friend. We were trying to meet somewhere and got confused
              about directions. In that small moment of miscommunication, a
              thought emerged:
            </Text>

            <Text
              style={[
                articleStyles.subhead,
                { color: themeColors.onBackground },
              ]}
            >
              What if navigation didn{"'"}t tell you every turn — but simply showed
              you where something is?
            </Text>
            <Text
              style={[
                articleStyles.body,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              Buenos Aires is vast, vibrant, overwhelming. Like many cities, it
              invites you to explore, but apps like Google Maps guide you in
              straight lines. Turn left. Turn right. Recalculate. You arrive,
              but you don{"'"}t really wander.
            </Text>
            <Text
              style={[
                articleStyles.body,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              Years later, in 2025, while traveling alone in A Coruña in
              northern Spain, the idea resurfaced. Before starting my walk, I
              found myself doing what I had done so many times before: opening
              Google Maps on one side, a local blog on the other, manually
              adding stops one by one into a list.
            </Text>
            <Text
              style={[
                articleStyles.body,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              Then I walked, staring at my phone, checking if I should turn left
              or right. And worst of all? I didn{"'"}t even know where to begin.
            </Text>
            <Text
              style={[
                articleStyles.body,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              When I finally arrived somewhere, there was no story. No context.
              No feeling.
            </Text>
            <Text
              style={[
                articleStyles.subhead,
                { color: themeColors.onBackground },
              ]}
            >
              That{"'"}s when Wandr became clear.
            </Text>
            <Text
              style={[
                articleStyles.subhead,
                { color: themeColors.onBackground },
              ]}
            >
              What if navigation worked like a compass?
            </Text>
            <Text
              style={[
                articleStyles.body,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              Just direction and distance.
              {"\n"}
              No turn-by-turn instructions.
              {"\n"}
              No pressure.
              {"\n"}
              No rushing.
            </Text>
            <Text
              style={[
                articleStyles.body,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              You move toward your destination — but you{"'"}re free to take the
              street that looks interesting. The one with music. The one with
              light. The one with life.
            </Text>
            <Text
              style={[
                articleStyles.body,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              And what if, instead of copying places from blogs, you could
              follow walking experiences curated by locals and travelers
              themselves?
            </Text>
            <Text
              style={[
                articleStyles.body,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              Wandr combines:
            </Text>
            <View style={styles.list}>
              <Text
                style={[
                  articleStyles.listItem,
                  { color: themeColors.onSurfaceVariant },
                ]}
              >
                • Compass-based navigation
              </Text>
              <Text
                style={[
                  articleStyles.listItem,
                  { color: themeColors.onSurfaceVariant },
                ]}
              >
                • Community-curated walking routes
              </Text>
              <Text
                style={[
                  articleStyles.listItem,
                  { color: themeColors.onSurfaceVariant },
                ]}
              >
                • A calmer way to explore
              </Text>
            </View>
            <Text
              style={[
                articleStyles.subhead,
                { color: themeColors.onBackground },
              ]}
            >
              It{"'"}s not about getting somewhere as fast as possible.
              {"\n"}
              It{"'"}s about enjoying the in-between.
            </Text>
            <Text
              style={[
                articleStyles.body,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              And exploration should be flexible.
            </Text>
            <Text
              style={[
                articleStyles.body,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              You can follow someone else{"'"}s curated guide and still make it your
              own. Want to stop at that restaurant your friend recommended? Add
              it. Want to skip a stop? Do it. Prefer starting from scratch and
              building your route as you go? You can.
            </Text>
            <Text
              style={[
                articleStyles.body,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              Wandr is built with simplicity in mind — a tool designed to help
              you discover cities in a more human way.
            </Text>
            <Text
              style={[
                articleStyles.body,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              Wander with direction.
              {"\n"}
              <Text
                style={[
                  articleStyles.subhead,
                  { color: themeColors.onBackground },
                ]}
              >
                Not instructions.
              </Text>
            </Text>
          </View>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  // Outer section: full width, horizontal padding (Flowbite px-4), vertical padding (pt-8 pb-16 lg:pt-16 lg:pb-24).
  articleSection: {
    width: "100%",
    paddingVertical: spacing.xxl,
    paddingHorizontal: layout.contentHorizontalPaddingMin,
    alignItems: "center",
  },
  // Centered column, max 672px (Flowbite max-w-2xl).
  articleInner: {
    maxWidth: ARTICLE_MAX_WIDTH,
    width: "100%",
    alignSelf: "center",
  },
  // Article content: left-aligned text (Flowbite format alignment).
  articleContent: {
    width: "100%",
  },
  /** Page title: uses landing CTA title (36px) for website consistency with Contact, Community, Press, Help. */
  title: {
    ...typography[typography.landing.ctaTitle],
    textAlign: "left",
  },
  // Lead paragraph: same as body (web page body token).
  lead: {
    ...typography.bodyLarge,
    marginBottom: spacing.md,
    textAlign: "left",
  },
  // Body: web page body (single token for all web pages).
  body: {
    ...typography.bodyLarge,
    marginBottom: spacing.md,
    textAlign: "left",
  },
  // Smaller body on narrow screens (web page secondary).
  bodySm: {
    ...typography.bodyMedium,
    marginBottom: spacing.md,
    textAlign: "left",
  },
  subhead: {
    ...typography.titleMedium,
    marginBottom: spacing.sm,
    textAlign: "left",
  },
  list: {
    marginBottom: spacing.md,
    gap: spacing.xs,
  },
  listItem: {
    ...typography.bodyLarge,
    paddingLeft: spacing.sm,
    textAlign: "left",
  },
  listItemSm: {
    ...typography.bodyMedium,
    paddingLeft: spacing.sm,
    textAlign: "left",
  },
});
