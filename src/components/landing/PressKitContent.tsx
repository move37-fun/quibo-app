/**
 * Press kit page content: intro, key features, pricing, links, assets (logos + screenshots),
 * contact, and download CTA. Design-token based; minimal, journalist-ready layout.
 */
import React, { useState } from "react";
import {
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useTheme } from "../../contexts/ThemeContext";
import { appendRemoteAssetsCacheQuery } from "../../lib/append-remote-assets-cache-query";
import { Button } from "../buttons";
import type { PressAsset } from "./pressAssets";
import { PRESS_LOGO_ASSETS, PRESS_SCREENSHOT_ASSETS } from "./pressAssets";
import { PressAssetCard } from "./PressAssetCard";

import {
  borderRadius,
  layout,
  spacing,
  typography,
} from "../../constants/design";
import { useTranslation } from "../../hooks/useTranslation";
import { opacity } from "../../constants/theme";

/** Max width for content column; matches About page (Flowbite max-w-2xl = 672px). */
const ARTICLE_MAX_WIDTH = 672;

/** Screenshot image height; all screenshot cards use this for uniform size. Aspect 9:19 (phone). */
const SCREENSHOT_IMAGE_HEIGHT = 300;
const SCREENSHOT_ASPECT_RATIO = 9 / 19;
const SCREENSHOT_IMAGE_WIDTH = Math.round(
  SCREENSHOT_IMAGE_HEIGHT * SCREENSHOT_ASPECT_RATIO,
);

/** Bottom padding for caption area so last line doesn't touch card edge when caption wraps. */
const CAPTION_BOTTOM_PADDING = spacing.sm;
/** Caption area min height: 2 lines + figcaption marginTop + bottom padding so fixed-height cards reserve space. */
const CAPTION_MIN_HEIGHT =
  (typography.bodyMedium.lineHeight ?? 20) * 2 +
  spacing.sm +
  CAPTION_BOTTOM_PADDING;

/** Fixed image and card dimensions per logo subsection so all cards in a subsection match. Card height includes room for caption bottom padding. */
const LOGO_SUBSECTION_DIMENSIONS: Record<
  string,
  { imageWidth: number; imageHeight: number; cardWidth: number; cardHeight: number }
> = {
  Horizontal: {
    imageWidth: 240,
    imageHeight: 72,
    cardWidth: 256,
    cardHeight: 128 + CAPTION_BOTTOM_PADDING,
  },
  /** Wider card so captions like "Vertical logo (light, framed)" wrap to at most two lines. */
  Vertical: {
    imageWidth: 96,
    imageHeight: 160,
    cardWidth: 152,
    cardHeight: 216 + CAPTION_BOTTOM_PADDING,
  },
  Brandmark: {
    imageWidth: 112,
    imageHeight: 112,
    cardWidth: 128,
    cardHeight: 168 + CAPTION_BOTTOM_PADDING,
  },
  Wordmark: {
    imageWidth: 240,
    imageHeight: 72,
    cardWidth: 256,
    cardHeight: 128 + CAPTION_BOTTOM_PADDING,
  },
  Favicon: {
    imageWidth: 64,
    imageHeight: 64,
    cardWidth: 80,
    cardHeight: 120 + CAPTION_BOTTOM_PADDING,
  },
  "App icon": {
    imageWidth: 112,
    imageHeight: 112,
    cardWidth: 128,
    cardHeight: 168 + CAPTION_BOTTOM_PADDING,
  },
};

/** Logo folder name to display label for Assets subsections (Horizontal, Brandmark, etc.). */
const LOGO_SUBSECTION_LABELS: Record<string, string> = {
  "01_horizontal": "Horizontal",
  "02_vertical": "Vertical",
  "03_brandmark": "Brandmark",
  "04_wordmark": "Wordmark",
  "05_favicon": "Favicon",
  "06_app_icon": "App icon",
};

function getLogoSubsection(path: string): string {
  const match = path.match(/logos\/(\d+_[^/]+)\//);
  if (!match) return "Other";
  return LOGO_SUBSECTION_LABELS[match[1]] ?? match[1];
}

/** Group logo assets by subsection for display. */
function groupLogosBySubsection(
  assets: PressAsset[],
): { title: string; assets: PressAsset[] }[] {
  const byTitle = new Map<string, PressAsset[]>();
  for (const asset of assets) {
    const title = getLogoSubsection(asset.path);
    if (!byTitle.has(title)) byTitle.set(title, []);
    byTitle.get(title)!.push(asset);
  }
  const order = Object.values(LOGO_SUBSECTION_LABELS);
  return order
    .filter((title) => byTitle.has(title))
    .map((title) => ({ title, assets: byTitle.get(title)! }));
}

const PRESS_EMAIL = "hello@wandr.guide";
const PRESS_WEBSITE = "https://www.wandr.guide";
const PRESS_SUBJECT = "Press inquiry: Wandr";

/** When set (e.g. Supabase press-kit bucket), press assets load from this URL instead of bundled /press/.... */
const PRESS_ASSETS_BASE_URL = (
  typeof process !== "undefined"
    ? process.env.EXPO_PUBLIC_PRESS_ASSETS_BASE_URL ?? ""
    : ""
).trim();

/** Base URL for press assets: external when EXPO_PUBLIC_PRESS_ASSETS_BASE_URL set, else web relative / native origin. */
const PRESS_ASSET_BASE = PRESS_ASSETS_BASE_URL
  ? PRESS_ASSETS_BASE_URL
  : typeof window !== "undefined" && window.location?.origin
    ? ""
    : PRESS_WEBSITE;

/** Press asset path helper: returns URI for press files (external base URL or web: /press/..., native: full URL). */
function pressAssetPath(path: string): string {
  if (PRESS_ASSETS_BASE_URL) {
    return appendRemoteAssetsCacheQuery(
      `${PRESS_ASSETS_BASE_URL}/${path}`,
    );
  }
  return `${PRESS_ASSET_BASE}/press/${path}`;
}

/** Absolute URL for a press asset (used when opening image in new tab). */
function getPressAssetAbsoluteUrl(path: string): string {
  if (PRESS_ASSETS_BASE_URL) {
    return appendRemoteAssetsCacheQuery(
      `${PRESS_ASSETS_BASE_URL}/${path}`,
    );
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/press/${path}`;
  }
  return `${PRESS_WEBSITE}/press/${path}`;
}

/**
 * Web: same-tab navigation for file download so the zip is downloaded instead of opened in a new tab.
 * Native: opens the full URL via Linking.openURL.
 * Accepts full URLs (e.g. Supabase Storage) or relative paths (legacy bundled zip).
 */
function openDownloadUrl(urlOrPath: string): void {
  const href = urlOrPath.startsWith("http")
    ? urlOrPath
    : `${PRESS_WEBSITE}${urlOrPath}`;
  if (Platform.OS === "web" && typeof window !== "undefined") {
    (window as Window & { location: { href: string } }).location.href = href;
  } else {
    Linking.openURL(href);
  }
}

/** What Makes Wandr Different: journalist-friendly descriptions (bullet list). */
const PRESS_FEATURES = [
  {
    title: "Compass Navigation",
    description:
      "Wandr replaces turn-by-turn directions with a directional compass. Users see which way to go and decide how to get there. This reduces screen time and encourages presence, curiosity, and spontaneous discovery.",
  },
  {
    title: "Point-to-Point Exploration",
    description:
      'Select a place and follow the compass. There are no "turn left in 50 m" prompts — just a clear direction. It\'s ideal for walking and discovering neighborhoods organically.',
  },
  {
    title: "Community-Made Guides",
    description:
      "Guides and places are created and curated by the community. Anyone can build and share a walking guide. Coverage grows city by city through local contributions.",
  },
  {
    title: "Shareable Routes",
    description:
      "Users can share their routes with others. Readers, travelers, and friends can follow the same path inside the app.",
  },
];

/** Positioning section: bullet list. */
const PRESS_POSITIONING_BULLETS = [
  "Traditional navigation apps (optimization-driven)",
  "Travel guides (curated but static)",
  "And slow travel philosophy (experience-driven exploration)",
];

/** Press kit download URL: external storage when set, else relative path (legacy/local). */
const PRESS_KIT_DOWNLOAD_URL_RAW =
  process.env.EXPO_PUBLIC_PRESS_KIT_URL || "/wandr-press-kit.zip";
const PRESS_KIT_DOWNLOAD_URL =
  PRESS_KIT_DOWNLOAD_URL_RAW.startsWith("http://") ||
  PRESS_KIT_DOWNLOAD_URL_RAW.startsWith("https://")
    ? appendRemoteAssetsCacheQuery(PRESS_KIT_DOWNLOAD_URL_RAW)
    : PRESS_KIT_DOWNLOAD_URL_RAW;

/** Links for the Links section: mailto, external, or download. */
const PRESS_LINKS: {
  label: string;
  type: "mailto" | "external" | "download";
  href?: string;
}[] = [
  { label: PRESS_EMAIL, type: "mailto" },
  { label: "Website", type: "external", href: PRESS_WEBSITE },
  {
    label: "Download press kit",
    type: "download",
    href: PRESS_KIT_DOWNLOAD_URL,
  },
];

/** Key for which link is hovered (web only); used for underline hover effect. */
const HOVER_KEY_LINKS = "links";
const HOVER_KEY_CONTACT_US = "contact-us";
const HOVER_KEY_CONTACT_EMAIL = "contact-email";
const HOVER_KEY_REQUEST_EMAIL = "request-email";

export function PressKitContent() {
  const { themeColors } = useTheme();
  const { translations } = useTranslation();
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const isWeb = Platform.OS === "web";

  const handleEmailPress = () => {
    Linking.openURL(
      `mailto:${PRESS_EMAIL}?subject=${encodeURIComponent(PRESS_SUBJECT)}`,
    );
  };

  const handleLinkPress = (item: (typeof PRESS_LINKS)[0]) => {
    if (item.type === "mailto") {
      handleEmailPress();
      return;
    }
    if (item.type === "download" && item.href) {
      openDownloadUrl(item.href);
      return;
    }
    if (item.type === "external" && item.href) {
      if (Platform.OS === "web" && typeof window !== "undefined") {
        window.open(item.href, "_blank", "noopener,noreferrer");
      } else {
        Linking.openURL(item.href);
      }
    }
  };

  // Same vertical padding as About page: spacing.xxl for sections and from navbar.
  const sectionPaddingVertical = spacing.xxl;

  return (
    <View style={styles.wrapper}>
      {/* 1. Press Kit title + Overview */}
      <View
        style={[
          styles.section,
          {
            paddingVertical: sectionPaddingVertical,
            backgroundColor: themeColors.surface,
          },
        ]}
      >
        <View style={styles.contentInner}>
          <Text
            style={[styles.pageTitle, { color: themeColors.onSurface }]}
            accessibilityRole="header"
          >
            Press Kit
          </Text>
          <Text
            style={[styles.sectionTitle, { color: themeColors.onSurface }]}
            accessibilityRole="header"
          >
            Overview
          </Text>
          <View style={styles.overviewContent}>
            <Text
              style={[styles.body, { color: themeColors.onSurfaceVariant }]}
            >
              <Text
                style={[
                  styles.bodyBold,
                  { color: themeColors.onSurfaceVariant },
                ]}
              >
                Wandr
              </Text>{" "}
              is a compass-based walking app that helps people explore cities
              without turn-by-turn navigation.
            </Text>
            <Text
              style={[styles.body, { color: themeColors.onSurfaceVariant }]}
            >
              Instead of telling users exactly where to turn, Wandr shows a
              simple directional compass. You pick a destination, follow the
              direction, and choose your own path.
            </Text>
            <Text
              style={[
                styles.body,
                styles.overviewBullets,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              No step-by-step instructions.{"\n"}No ads.{"\n"}No tracking.
            </Text>
            <Text
              style={[styles.body, { color: themeColors.onSurfaceVariant }]}
            >
              Wandr is designed for exploration over optimization — a calmer way
              to discover cities.
            </Text>
          </View>
        </View>
      </View>

      {/* 2. What Makes Wandr Different (bullet list: • title + description) */}
      <View
        style={[
          styles.section,
          {
            paddingVertical: sectionPaddingVertical,
            backgroundColor: themeColors.background,
          },
        ]}
      >
        <View style={styles.contentInner}>
          <Text
            style={[styles.sectionTitle, { color: themeColors.onSurface }]}
            accessibilityRole="header"
          >
            What Makes Wandr Different
          </Text>
          <View style={styles.list} accessibilityRole="list">
            {PRESS_FEATURES.map((feature) => (
              <View key={feature.title} style={styles.listItemWrap}>
                <View style={styles.listItemTitleRow}>
                  <Text
                    style={[
                      styles.listItemBullet,
                      { color: themeColors.onSurfaceVariant },
                    ]}
                  >
                    •
                  </Text>
                  <Text
                    style={[
                      styles.featureTitle,
                      { color: themeColors.onSurface },
                    ]}
                  >
                    {feature.title}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.listItemDescription,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  {feature.description}
                </Text>
              </View>
            ))}
          </View>
        </View>
      </View>

      {/* 3. Positioning */}
      <View
        style={[
          styles.section,
          {
            paddingVertical: sectionPaddingVertical,
            backgroundColor: themeColors.surface,
          },
        ]}
      >
        <View style={styles.contentInner}>
          <Text
            style={[styles.sectionTitle, { color: themeColors.onSurface }]}
            accessibilityRole="header"
          >
            Positioning
          </Text>
          <Text style={[styles.body, { color: themeColors.onSurfaceVariant }]}>
            Wandr sits somewhere between:
          </Text>
          <View style={styles.list} accessibilityRole="list">
            {PRESS_POSITIONING_BULLETS.map((bullet) => (
              <View key={bullet} style={styles.listItemRow}>
                <Text
                  style={[
                    styles.listItem,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  •{" "}
                </Text>
                <Text
                  style={[
                    styles.listItemDescription,
                    styles.positioningBullet,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  {bullet}
                </Text>
              </View>
            ))}
          </View>
          <Text
            style={[
              styles.body,
              styles.pricingBody,
              { color: themeColors.onSurfaceVariant },
            ]}
          >
            It combines digital direction with analog wandering.
          </Text>
        </View>
      </View>

      {/* 4. Privacy & Pricing */}
      <View
        style={[
          styles.section,
          {
            paddingVertical: sectionPaddingVertical,
            backgroundColor: themeColors.background,
          },
        ]}
      >
        <View style={styles.contentInner}>
          <View style={styles.pricingContent}>
            <Text
              style={[styles.sectionTitle, { color: themeColors.onSurface }]}
              accessibilityRole="header"
            >
              Privacy & Pricing
            </Text>
            <Text
              style={[styles.body, { color: themeColors.onSurfaceVariant }]}
            >
              Wandr is free during early access.
            </Text>
            <Text
              style={[styles.body, { color: themeColors.onSurfaceVariant }]}
            >
              Users who join as{" "}
              <Text
                style={[
                  styles.bodyBold,
                  { color: themeColors.onSurfaceVariant },
                ]}
              >
                Founding Explorers
              </Text>{" "}
              receive lifetime access.
            </Text>
            <Text
              style={[styles.body, { color: themeColors.onSurfaceVariant }]}
            >
              There are:
            </Text>
            <View style={styles.list} accessibilityRole="list">
              <View style={styles.listItemRow}>
                <Text
                  style={[
                    styles.listItem,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  •{" "}
                </Text>
                <Text
                  style={[
                    styles.listItemLinkText,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  No ads
                </Text>
              </View>
              <View style={styles.listItemRow}>
                <Text
                  style={[
                    styles.listItem,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  •{" "}
                </Text>
                <Text
                  style={[
                    styles.listItemLinkText,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  No tracking
                </Text>
              </View>
              <View style={styles.listItemRow}>
                <Text
                  style={[
                    styles.listItem,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  •{" "}
                </Text>
                <Text
                  style={[
                    styles.listItemLinkText,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  No data selling
                </Text>
              </View>
            </View>
            <Text
              style={[
                styles.body,
                styles.pricingBody,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              Your movement {"isn't"} a product.
            </Text>
          </View>
        </View>
      </View>

      {/* 5. Links (bullet list) */}
      <View
        style={[
          styles.section,
          {
            paddingVertical: sectionPaddingVertical,
            backgroundColor: themeColors.surface,
          },
        ]}
      >
        <View style={styles.contentInner}>
          <Text
            style={[styles.sectionTitle, { color: themeColors.onSurface }]}
            accessibilityRole="header"
          >
            Links
          </Text>
          <View style={styles.list} accessibilityRole="list">
            {PRESS_LINKS.map((item) => (
              <View key={item.label} style={styles.listItemRow}>
                <Text
                  style={[
                    styles.listItem,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  •{" "}
                </Text>
                <Pressable
                  onPress={() => handleLinkPress(item)}
                  style={({ pressed }) => [
                    styles.listItemTouchable,
                    pressed && styles.listItemTouchablePressed,
                  ]}
                  accessibilityRole="link"
                  {...(isWeb && {
                    onMouseEnter: () =>
                      setHoveredKey(`${HOVER_KEY_LINKS}-${item.label}`),
                    onMouseLeave: () => setHoveredKey(null),
                  })}
                >
                  <Text
                    style={[
                      styles.listItemLinkText,
                      { color: themeColors.primary },
                      isWeb &&
                        hoveredKey === `${HOVER_KEY_LINKS}-${item.label}` &&
                        styles.linkHover,
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              </View>
            ))}
          </View>
        </View>
      </View>

      {/* 6. Assets (Logos + Screenshots) */}
      <View
        style={[
          styles.section,
          {
            paddingVertical: sectionPaddingVertical,
            backgroundColor: themeColors.background,
          },
        ]}
      >
        <View style={styles.contentInner}>
          <Text
            style={[styles.sectionTitle, { color: themeColors.onSurface }]}
            accessibilityRole="header"
          >
            Assets
          </Text>
          {/* First block: no extra top margin so "Assets" → "Logos:" matches "Pricing" → description (spacing.lg). */}
          <View style={[styles.assetsBlock, styles.assetsBlockFirst]}>
            <Text
              style={[styles.subsectionTitle, { color: themeColors.onSurface }]}
            >
              Logos:
            </Text>
            <Text
              style={[
                styles.body,
                styles.assetsCopy,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              Please do not modify the gradient or alter proportions.
            </Text>
            {groupLogosBySubsection(PRESS_LOGO_ASSETS).map(
              ({ title, assets: subsectionAssets }) => {
                const dims = LOGO_SUBSECTION_DIMENSIONS[title];
                return (
                  <View key={title} style={styles.logoSubsectionBlock}>
                    <Text
                      style={[
                        styles.logoSubsectionTitle,
                        { color: themeColors.onSurface },
                      ]}
                    >
                      {title}
                    </Text>
                    <View style={styles.logosRow}>
                      {subsectionAssets.map((asset) => (
                        <PressAssetCard
                          key={asset.path}
                          source={{ uri: pressAssetPath(asset.path) }}
                          caption={asset.caption}
                          href={getPressAssetAbsoluteUrl(asset.path)}
                          imageStyle={
                            dims
                              ? [
                                  styles.logoImageFixed,
                                  {
                                    width: dims.imageWidth,
                                    height: dims.imageHeight,
                                  },
                                ]
                              : styles.logoImage
                          }
                          captionColor={themeColors.onSurfaceVariant}
                          contentFit="contain"
                          cardContainerStyle={[
                            styles.logoCardContainer,
                            {
                              backgroundColor: themeColors.surfaceContainerLow,
                              ...(dims && {
                                width: dims.cardWidth,
                                height: dims.cardHeight,
                              }),
                            },
                          ]}
                          captionContainerStyle={
                            dims ? styles.captionAreaFixed : undefined
                          }
                        />
                      ))}
                    </View>
                  </View>
                );
              },
            )}
          </View>
          <View style={styles.assetsBlock}>
            <Text
              style={[styles.subsectionTitle, { color: themeColors.onSurface }]}
            >
              Screenshots:
            </Text>
            <View style={styles.screenshotGrid}>
              {PRESS_SCREENSHOT_ASSETS.map((asset) => (
                <PressAssetCard
                  key={asset.path}
                  source={{ uri: pressAssetPath(asset.path) }}
                  caption={asset.caption}
                  href={getPressAssetAbsoluteUrl(asset.path)}
                  imageStyle={styles.screenshotImage}
                  captionColor={themeColors.onSurfaceVariant}
                  cardContainerStyle={[
                    styles.screenshotCardContainer,
                    { backgroundColor: themeColors.surfaceContainerLow },
                  ]}
                  captionContainerStyle={styles.captionAreaFixed}
                />
              ))}
            </View>
          </View>
        </View>
      </View>

      {/* 7. Contact */}
      <View
        style={[
          styles.section,
          {
            paddingVertical: sectionPaddingVertical,
            backgroundColor: themeColors.surface,
          },
        ]}
      >
        <View style={styles.contentInner}>
          <Text
            style={[styles.sectionTitle, { color: themeColors.onSurface }]}
            accessibilityRole="header"
          >
            Contact
          </Text>
          <Text
            style={[
              styles.body,
              styles.contactIntro,
              { color: themeColors.onSurfaceVariant },
            ]}
          >
            For additional information and media assets, feel free to{" "}
            <Pressable
              onPress={handleEmailPress}
              style={styles.inlineLinkWrap}
              accessibilityRole="link"
              accessibilityLabel={translations.common.contactUs}
              {...(isWeb && {
                onMouseEnter: () => setHoveredKey(HOVER_KEY_CONTACT_US),
                onMouseLeave: () => setHoveredKey(null),
              })}
            >
              <Text
                style={[
                  styles.inlineLinkBold,
                  { color: themeColors.primary },
                  isWeb &&
                    hoveredKey === HOVER_KEY_CONTACT_US &&
                    styles.linkHover,
                ]}
              >
                contact us
              </Text>
            </Pressable>
            .
          </Text>
          <Pressable
            onPress={handleEmailPress}
            style={({ pressed }) => [
              styles.emailWrap,
              pressed && styles.emailWrapPressed,
            ]}
            accessibilityRole="link"
            accessibilityLabel={`Email: ${PRESS_EMAIL}`}
            {...(isWeb && {
              onMouseEnter: () => setHoveredKey(HOVER_KEY_CONTACT_EMAIL),
              onMouseLeave: () => setHoveredKey(null),
            })}
          >
            <Text
              style={[
                styles.email,
                { color: themeColors.primary },
                isWeb &&
                  hoveredKey === HOVER_KEY_CONTACT_EMAIL &&
                  styles.linkHover,
              ]}
            >
              {PRESS_EMAIL}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* 8. Download CTA */}
      <View
        style={[
          styles.section,
          styles.downloadSection,
          {
            paddingVertical: sectionPaddingVertical,
            backgroundColor: themeColors.background,
          },
        ]}
      >
        <View style={styles.contentInner}>
          <Text style={[styles.sectionTitle, { color: themeColors.onSurface }]}>
            Download press kit
          </Text>
          <Text
            style={[
              styles.body,
              styles.downloadIntro,
              { color: themeColors.onSurfaceVariant },
            ]}
          >
            Logos, screenshots, app icon, and a one-page overview in one zip
            file.
          </Text>
          <Button
            variant="filled"
            icon="download"
            onPress={() => openDownloadUrl(PRESS_KIT_DOWNLOAD_URL)}
            style={styles.downloadButton}
          >
            Download wandr-press-kit.zip
          </Button>
          <Text
            style={[
              styles.downloadFallback,
              { color: themeColors.onSurfaceVariant },
            ]}
          >
            Zip not available?{" "}
            <Pressable
              onPress={() =>
                Linking.openURL(
                  `mailto:${PRESS_EMAIL}?subject=${encodeURIComponent("Press kit request")}`,
                )
              }
              style={styles.inlineLinkWrap}
              accessibilityRole="link"
              {...(isWeb && {
                onMouseEnter: () => setHoveredKey(HOVER_KEY_REQUEST_EMAIL),
                onMouseLeave: () => setHoveredKey(null),
              })}
            >
              <Text
                style={[
                  styles.inlineLink,
                  { color: themeColors.primary },
                  isWeb &&
                    hoveredKey === HOVER_KEY_REQUEST_EMAIL &&
                    styles.linkHover,
                ]}
              >
                Request via email
              </Text>
            </Pressable>
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: "100%",
  },
  section: {
    width: "100%",
    paddingHorizontal: layout.contentHorizontalPaddingMin,
    alignItems: "center",
  },
  contentInner: {
    maxWidth: ARTICLE_MAX_WIDTH,
    width: "100%",
    alignSelf: "center",
  },
  pageTitle: {
    ...typography[typography.landing.ctaTitle],
    marginBottom: spacing.md,
    textAlign: "left",
  },
  introContent: {
    width: "100%",
  },
  overviewContent: {
    width: "100%",
    gap: spacing.md,
  },
  overviewBullets: {
    marginBottom: 0,
  },
  bodyBold: {
    ...typography.bodyLarge,
    fontWeight: "700",
  },
  body: {
    ...typography.bodyLarge,
    marginBottom: spacing.md,
    textAlign: "left",
  },
  /** Section heading (Overview, What Makes Wandr Different, etc.): smaller than page title, matches Community page hierarchy. */
  sectionTitle: {
    ...typography[typography.landing.featureTitle],
    marginBottom: spacing.lg,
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
  listItemWrap: {
    gap: spacing.xs,
  },
  /** Row for bullet + feature title (Password-requirements style). */
  listItemTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  listItemBullet: {
    ...typography.bodyLarge,
    textAlign: "left",
  },
  /** Feature title: medium weight, stands out above description (like "Password requirements"). */
  featureTitle: {
    ...typography.titleMedium,
    textAlign: "left",
  },
  listItemDescription: {
    ...typography.bodyLarge,
    paddingLeft: spacing.sm,
    textAlign: "left",
  },
  /** Positioning bullets: no extra left padding (row gap provides spacing from bullet). */
  positioningBullet: {
    paddingLeft: 0,
    flex: 1,
  },
  listItemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  listItemLinkText: {
    ...typography.bodyLarge,
  },
  listItemTouchable: {
    paddingVertical: spacing.xs,
    paddingHorizontal: 0,
  },
  listItemTouchablePressed: {
    opacity: opacity.pressedElement,
  },
  /** Web: underline on hover for link text. */
  linkHover: {
    textDecorationLine: "underline",
  },
  /** Wrapper for inline links (contact us, Request via email) so hover + press work without breaking text flow. */
  inlineLinkWrap: {
    alignSelf: "flex-start",
  },
  pricingContent: {
    width: "100%",
  },
  pricingBody: {
    marginBottom: spacing.none,
  },
  assetsBlock: {
    marginTop: spacing.xxl,
    gap: spacing.md,
  },
  /** First Assets block (Logos): no top margin so section title → subsection matches Pricing spacing. */
  assetsBlockFirst: {
    marginTop: 0,
  },
  /** Subsection heading (Logos, Screenshots): same prominence as feature titles. */
  subsectionTitle: {
    ...typography.titleMedium,
    marginBottom: spacing.sm,
    textAlign: "left",
  },
  assetsCopy: {
    marginBottom: spacing.sm,
  },
  logoSubsectionBlock: {
    marginTop: spacing.md,
    gap: spacing.sm,
  },
  logoSubsectionTitle: {
    ...typography.titleMedium,
    marginBottom: spacing.xs,
    textAlign: "left",
  },
  logosRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.lg,
  },
  /** Card container for logo cards: background + padding; width/height set per subsection for uniform cards. */
  logoCardContainer: {
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    overflow: "hidden",
  },
  /** Base for fixed-size logo image; width/height set per subsection. */
  logoImageFixed: {
    borderRadius: borderRadius.sm,
  },
  logoImage: {
    width: "100%",
    maxWidth: 280,
    height: 112,
    borderRadius: borderRadius.sm,
  },
  /** Caption area with min height so all cards in a row have the same total height; bottom padding so last line doesn't touch card edge. */
  captionAreaFixed: {
    flex: 1,
    minHeight: CAPTION_MIN_HEIGHT,
    paddingBottom: CAPTION_BOTTOM_PADDING,
  },
  screenshotGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.lg,
    marginTop: spacing.sm,
  },
  /** Card container for screenshot cards: fixed width and height so all cards match (caption 1 or 2 lines). */
  screenshotCardContainer: {
    width: SCREENSHOT_IMAGE_WIDTH + spacing.sm * 2,
    height: SCREENSHOT_IMAGE_HEIGHT + CAPTION_MIN_HEIGHT + spacing.sm * 2,
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    overflow: "hidden",
  },
  /** Uniform size for all screenshots (300px height, 9:19 aspect). */
  screenshotImage: {
    width: SCREENSHOT_IMAGE_WIDTH,
    height: SCREENSHOT_IMAGE_HEIGHT,
    borderRadius: borderRadius.sm,
  },
  contactIntro: {
    marginBottom: spacing.sm,
  },
  emailWrap: {
    paddingVertical: spacing.sm,
    paddingHorizontal: 0,
    marginBottom: spacing.md,
  },
  emailWrapPressed: {
    opacity: opacity.pressedElement,
  },
  email: {
    ...typography.titleLarge,
  },
  downloadSection: {
    paddingBottom: spacing.xxxl,
  },
  downloadIntro: {
    marginBottom: spacing.lg,
  },
  downloadButton: {
    alignSelf: "flex-start",
    marginBottom: spacing.md,
  },
  downloadFallback: {
    ...typography.bodySmall,
  },
  inlineLink: {
    ...typography.bodySmall,
  },
  inlineLinkBold: {
    ...typography.bodyLargeEmphasized,
  },
});
