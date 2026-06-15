/**
 * Landing home page content, structured like Flowbite's mobile app landing:
 * Hero, story bridge, core features grid, feature CTA sections (with screenshots),
 * Privacy & Pricing (trust), final CTA.
 */
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import React from "react";
import {
  ImageSourcePropType,
  Platform,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  borderRadius,
  components,
  containerWidth,
  iconSize,
  isWidthAtLeast,
  layout,
  spacing,
  typography,
} from "../../constants/design";
import { useTheme } from "../../contexts/ThemeContext";
import { useTranslation } from "../../hooks/useTranslation";
import { useWindowSizeClass } from "../../hooks/useWindowSizeClass";
import { appendRemoteAssetsCacheQuery } from "../../lib/append-remote-assets-cache-query";
import { Button } from "../buttons";
import { LandingStoreButton } from "./LandingStoreButton";
import { PhoneMockup } from "./PhoneMockup";

/**
 * Store URLs for landing page CTAs. On web we show both buttons; in native app
 * use StoreReview.storeUrl() for the current platform. Play Store uses package name from app.json.
 */
const APP_STORE_URL = "https://example.com/app-store";
const PLAY_STORE_URL = "https://example.com/play-store";

/** Set to true when app store reviews are available to show social proof (avatars, rating, review count). */
const SHOW_SOCIAL_PROOF = false;

/** Feature list for the platform grid (1 col on small, 2 cols at lg). */
const FEATURES = [
  {
    icon: "shield-account-outline" as const,
    title: "Auth ready",
    description:
      "Supabase sign-up, sign-in, email verification, password reset, and delete account flows included.",
  },
  {
    icon: "palette-outline" as const,
    title: "Material Design 3",
    description:
      "Theme tokens, React Native Paper components, and a consistent design system out of the box.",
  },
  {
    icon: "translate" as const,
    title: "Internationalization",
    description:
      "Multi-language microcopy with a typed locale structure — add your product strings in one place.",
  },
  {
    icon: "rocket-launch-outline" as const,
    title: "Ship faster",
    description:
      "CI, EAS workflows, Sentry, and Supabase migrations wired so you can focus on your product.",
  },
];

/**
 * Filenames for landing images (used when EXPO_PUBLIC_LANDING_IMAGES_BASE_URL is set).
 * Keys and names must match assets/landing/ when using bundled fallback.
 * followGuides = Paris mockup; getApp = Tokyo mockup (Get the app CTA); guidesCard = story bridge (02 pair).
 */
const LANDING_IMAGE_FILENAMES: Record<string, { light: string; dark: string }> =
  {
    hero: { light: "compass-guide-light.jpg", dark: "compass-guide-dark.jpg" },
    followGuides: {
      light: "guide-light-01-paris.jpg",
      dark: "guide-dark-01-paris.jpg",
    },
    bottomSheet: {
      light: "bottom-sheet-light.jpg",
      dark: "bottom-sheet-dark.jpg",
    },
    navigate: { light: "navigate-light.jpg", dark: "navigate-dark.jpg" },
    shareRoute: {
      light: "share-route-light.jpg",
      dark: "share-route-dark.jpg",
    },
    guidesCard: {
      light: "guide-light-02.jpg",
      dark: "guide-dark-02.jpg",
    },
    getApp: {
      light: "guide-light-01-tokyo.jpg",
      dark: "guide-dark-01-tokyo.jpg",
    },
  };

/** Base URL for landing images (e.g. Supabase Storage). When set on web, images load from URL instead of bundle. */
const LANDING_IMAGES_BASE_URL =
  typeof process !== "undefined"
    ? (process.env.EXPO_PUBLIC_LANDING_IMAGES_BASE_URL ?? "").trim()
    : "";

/** 1x1 transparent pixel; used when landing base URL is unset so we don't require deleted bundle assets. */
const PLACEHOLDER_IMAGE = {
  uri: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
};

/** Shape of landing section images on web (base URL or placeholder). */
interface LandingImagesWeb {
  hero: { light: ImageSourcePropType; dark: ImageSourcePropType };
  followGuides: {
    light: ImageSourcePropType;
    dark: ImageSourcePropType;
  };
  bottomSheet: {
    light: ImageSourcePropType;
    dark: ImageSourcePropType;
  };
  navigate: {
    light: ImageSourcePropType;
    dark: ImageSourcePropType;
  };
  shareRoute: {
    light: ImageSourcePropType;
    dark: ImageSourcePropType;
  };
  guidesCard: {
    light: ImageSourcePropType;
    dark: ImageSourcePropType;
  };
  getApp: {
    light: ImageSourcePropType;
    dark: ImageSourcePropType;
  };
}

/** Empty object type for native (no landing images bundled). */
type LandingImagesNative = Record<string, never>;

/** Landing screenshots are web-only; on native we avoid bundling. On web we use base URL or placeholder (local assets were removed). */
const LANDING_IMAGES: LandingImagesWeb | LandingImagesNative =
  Platform.OS === "web"
    ? (Object.fromEntries(
        Object.entries(LANDING_IMAGE_FILENAMES).map(([key, files]) => [
          key,
          LANDING_IMAGES_BASE_URL
            ? {
                light: {
                  uri: appendRemoteAssetsCacheQuery(
                    `${LANDING_IMAGES_BASE_URL}/${files.light}`,
                  ),
                },
                dark: {
                  uri: appendRemoteAssetsCacheQuery(
                    `${LANDING_IMAGES_BASE_URL}/${files.dark}`,
                  ),
                },
              }
            : { light: PLACEHOLDER_IMAGE, dark: PLACEHOLDER_IMAGE },
        ]),
      ) as unknown as LandingImagesWeb)
    : {};

/** Resolves section screenshot: theme-aware object → single source for current color scheme. */
function resolveSectionScreenshot(
  screenshot:
    | ImageSourcePropType
    | { light: ImageSourcePropType; dark: ImageSourcePropType }
    | undefined,
  colorScheme: "light" | "dark",
): ImageSourcePropType | undefined {
  if (screenshot == null) return undefined;
  if (
    typeof screenshot === "object" &&
    "light" in screenshot &&
    "dark" in screenshot
  )
    return colorScheme === "dark" ? screenshot.dark : screenshot.light;
  return screenshot as ImageSourcePropType;
}

/**
 * Feature CTA sections below hero (Flowbite-style alternating left/right).
 * Each section showcases one main feature; phone mockup is always visible (incl. small screens).
 * Optional `screenshot`: ImageSourcePropType or { light, dark } to show inside the phone (theme-aware).
 */
const FEATURE_CTA_SECTIONS: {
  title: string;
  description: string;
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  screenshot?:
    | ImageSourcePropType
    | { light: ImageSourcePropType; dark: ImageSourcePropType };
}[] = [
  {
    title: "Start with auth and settings",
    description:
      "Account screens, preferences, security, and help desk are ready — customize copy and add your features.",
    icon: "account-cog-outline" as const,
    screenshot:
      "followGuides" in LANDING_IMAGES
        ? LANDING_IMAGES.followGuides
        : undefined,
  },
  {
    title: "Lean native dependencies",
    description:
      "Phase 2 trims map and navigation packages so your fork stays focused on what you actually ship.",
    icon: "package-variant-closed",
    screenshot:
      "bottomSheet" in LANDING_IMAGES ? LANDING_IMAGES.bottomSheet : undefined,
  },
  {
    title: "Web landing included",
    description:
      "Marketing layout with hero, features, help, terms, and privacy pages for your public site.",
    icon: "web",
    screenshot:
      "navigate" in LANDING_IMAGES ? LANDING_IMAGES.navigate : undefined,
  },
  {
    title: "Extend the template",
    description:
      "Add routes under src/app/, screens under src/screens/, and reuse components from src/components/.",
    icon: "hammer-wrench",
    screenshot:
      "shareRoute" in LANDING_IMAGES ? LANDING_IMAGES.shareRoute : undefined,
  },
];

/** Story bridge section now follows CTA structure (title + body + phone mockup) for visual consistency. */
const STORY_BRIDGE_SECTION: {
  title: string;
  description: string;
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  screenshot?:
    | ImageSourcePropType
    | { light: ImageSourcePropType; dark: ImageSourcePropType };
} = {
  title: "Built from a production app",
  description:
    "App Starter keeps the platform pieces that matter — auth, i18n, design system, CI, and EAS — without the sample product code.",
  icon: "source-branch",
  screenshot:
    "guidesCard" in LANDING_IMAGES ? LANDING_IMAGES.guidesCard : undefined,
};

/** Chunk array into rows of N (for Flowbite-style 2-col grid at lg). */
function chunk<T>(items: T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    rows.push(items.slice(i, i + size));
  return rows;
}

export function LandingHomeContent() {
  const router = useRouter();
  const { themeColors, colorScheme } = useTheme();
  const { translations } = useTranslation();
  const tCommon = translations.common;
  const { width: widthClass } = useWindowSizeClass();
  const isGetAppDesktop = isWidthAtLeast(widthClass, "medium");
  const isFeatureLg = isWidthAtLeast(widthClass, "expanded");

  const heroScreenshotSource = resolveSectionScreenshot(
    "hero" in LANDING_IMAGES ? LANDING_IMAGES.hero : undefined,
    colorScheme,
  );

  const getAppScreenshotSource = resolveSectionScreenshot(
    "getApp" in LANDING_IMAGES ? LANDING_IMAGES.getApp : undefined,
    colorScheme,
  );
  const storyBridgeScreenshotSource = resolveSectionScreenshot(
    STORY_BRIDGE_SECTION.screenshot,
    colorScheme,
  );

  return (
    <View style={styles.wrapper}>
      {/* Hero: Flowbite-style centered block with headline, subtitle, store buttons, phone mockup, social proof */}
      <View style={styles.hero}>
        <View style={styles.heroTextBlock}>
          <Text
            style={[
              isWidthAtLeast(widthClass, "expanded")
                ? styles.heroTitleLg
                : isWidthAtLeast(widthClass, "medium")
                  ? styles.heroTitle
                  : styles.heroTitleSmall,
              { color: themeColors.onBackground },
            ]}
          >
            Build your next app faster
          </Text>
          <Text
            style={[
              styles.heroSubtitle,
              isWidthAtLeast(widthClass, "expanded") && styles.heroSubtitleLg,
              {
                color: themeColors.onSurfaceVariant,
                paddingHorizontal: isWidthAtLeast(widthClass, "large")
                  ? spacing.xl * 6
                  : isWidthAtLeast(widthClass, "medium")
                    ? spacing.xl * 2
                    : 0,
              },
            ]}
          >
            A cross-platform Expo template with Supabase auth, M3 components,
            i18n, and production workflows — ready for your product code.
          </Text>
        </View>

        <View style={styles.heroCtas}>
          <LandingStoreButton
            store="apple"
            url={APP_STORE_URL}
            fillWidth
            backgroundColor={themeColors.onBackground}
            iconAndTextColor={themeColors.surface}
          />
          <View style={styles.playStoreColumnHero}>
            <LandingStoreButton
              store="google"
              url={PLAY_STORE_URL}
              fillWidth
              fillWidthVariant="stretch"
              disabled
              accessibilityHint={tCommon.playStoreComingSoon}
              backgroundColor={themeColors.onBackground}
              iconAndTextColor={themeColors.surface}
            />
            <Text
              style={[
                styles.playStoreComingSoonNote,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              {tCommon.playStoreComingSoon}
            </Text>
          </View>
        </View>

        <View style={styles.phoneMockupWrap}>
          <PhoneMockup
            size="large"
            frameColor={themeColors.onBackground}
            screenBackgroundColor={themeColors.surface}
            placeholderBackgroundColor={themeColors.surfaceContainerLow}
          >
            {heroScreenshotSource ? (
              <Image
                source={heroScreenshotSource}
                style={styles.heroScreenshot}
                contentFit="cover"
              />
            ) : (
              <MaterialCommunityIcons
                name="cellphone"
                size={iconSize.xl}
                color={themeColors.onSurfaceVariant}
              />
            )}
          </PhoneMockup>
        </View>

        {/* Social proof: avatar stack, divider, star rating and review count (hidden until app store reviews exist). */}
        {SHOW_SOCIAL_PROOF && (
          <View style={styles.socialProof}>
            <View style={styles.avatarStack}>
              {[0, 1, 2, 3].map((i) => (
                <View
                  key={i}
                  style={[
                    styles.avatarCircle,
                    i > 0 && styles.avatarCircleOverlap,
                    {
                      backgroundColor: themeColors.primaryContainer,
                      borderColor: themeColors.surface,
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name="account"
                    size={iconSize.sm}
                    color={themeColors.onPrimaryContainer}
                  />
                </View>
              ))}
            </View>
            <View
              style={[
                styles.socialProofDivider,
                { backgroundColor: themeColors.outlineVariant },
              ]}
            />
            <View style={styles.ratingBlock}>
              <View style={styles.starsRow}>
                {[1, 2, 3, 4, 5].map((i) => (
                  <MaterialCommunityIcons
                    key={i}
                    name="star"
                    size={iconSize.sm}
                    color={themeColors.primary}
                  />
                ))}
                <Text
                  style={[
                    styles.ratingValue,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  5.0
                </Text>
              </View>
              <Text
                style={[
                  styles.ratingLabel,
                  { color: themeColors.onSurfaceVariant },
                ]}
              >
                Rated best over{" "}
                <Text
                  style={[
                    styles.ratingLabelBold,
                    { color: themeColors.onBackground },
                  ]}
                >
                  15.7k+
                </Text>{" "}
                reviews
              </Text>
            </View>
          </View>
        )}
      </View>

      {/* Feature section: Flowbite layout — max-w-3xl header, grid-cols-1 lg:grid-cols-2, mt-8 lg:mt-16, then CTA. */}
      <View style={styles.section}>
        <View
          style={[
            styles.sectionHeader,
            { maxWidth: layout.sectionHeaderMaxWidth },
          ]}
        >
          <Text
            style={[
              styles.sectionTitle,
              isWidthAtLeast(widthClass, "medium") && styles.sectionTitleSm,
              { color: themeColors.onBackground },
            ]}
          >
            Platform features included
          </Text>
          <Text
            style={[
              styles.sectionSubtitle,
              isWidthAtLeast(widthClass, "medium") && styles.sectionSubtitleSm,
              { color: themeColors.onSurfaceVariant },
            ]}
          >
            Auth, settings, i18n, M3 components, landing pages, and CI/EAS
            pipelines — customize and extend for your product.
          </Text>
        </View>

        <View
          style={[
            styles.featureBox,
            {
              backgroundColor: themeColors.surfaceContainer,
              marginTop: isFeatureLg ? spacing.xxxl : spacing.xl,
            },
          ]}
        >
          <View style={styles.featureGrid}>
            {isFeatureLg
              ? chunk(FEATURES, 2).map((row, rowIndex) => (
                  <View key={rowIndex} style={styles.featureGridRow}>
                    {row.map(({ icon, title, description }) => (
                      <View
                        key={title}
                        style={[styles.featureRow, styles.featureRowFlex]}
                      >
                        <View
                          style={[
                            styles.featureIconCircle,
                            {
                              backgroundColor: themeColors.surfaceContainerHigh,
                            },
                          ]}
                        >
                          <MaterialCommunityIcons
                            name={icon}
                            size={iconSize.lg}
                            color={themeColors.primary}
                          />
                        </View>
                        <View style={styles.featureTextBlock}>
                          <Text
                            style={[
                              styles.featureTitle,
                              isWidthAtLeast(widthClass, "medium") &&
                                styles.featureTitleSm,
                              { color: themeColors.onSurface },
                            ]}
                          >
                            {title}
                          </Text>
                          <Text
                            style={[
                              styles.featureDescription,
                              { color: themeColors.onSurfaceVariant },
                            ]}
                          >
                            {description}
                          </Text>
                        </View>
                      </View>
                    ))}
                  </View>
                ))
              : FEATURES.map(({ icon, title, description }) => (
                  <View
                    key={title}
                    style={[styles.featureRow, styles.featureItemFullWidth]}
                  >
                    <View
                      style={[
                        styles.featureIconCircle,
                        { backgroundColor: themeColors.surfaceContainerHigh },
                      ]}
                    >
                      <MaterialCommunityIcons
                        name={icon}
                        size={iconSize.lg}
                        color={themeColors.primary}
                      />
                    </View>
                    <View style={styles.featureTextBlock}>
                      <Text
                        style={[
                          styles.featureTitle,
                          isWidthAtLeast(widthClass, "medium") &&
                            styles.featureTitleSm,
                          { color: themeColors.onSurface },
                        ]}
                      >
                        {title}
                      </Text>
                      <Text
                        style={[
                          styles.featureDescription,
                          { color: themeColors.onSurfaceVariant },
                        ]}
                      >
                        {description}
                      </Text>
                    </View>
                  </View>
                ))}
          </View>
        </View>
      </View>

      {/* Story bridge: same CTA pattern (title + body + phone) for section-level consistency. */}
      <View
        style={[
          styles.storyBridgeOuter,
          { backgroundColor: themeColors.surface },
        ]}
      >
        <View style={styles.storyBridgeInner}>
          <View
            style={[
              styles.ctaSectionTextBlock,
              styles.ctaSectionTextBlockCentered,
            ]}
          >
            <Text
              style={[
                styles.storyBridgeTitle,
                styles.ctaSectionTitleCentered,
                { color: themeColors.onSurface },
              ]}
            >
              {STORY_BRIDGE_SECTION.title}
            </Text>
            <Text
              style={[
                styles.storyBridgeText,
                isWidthAtLeast(widthClass, "medium") &&
                  styles.sectionSubtitleSm,
                styles.ctaSectionBodyCentered,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              {STORY_BRIDGE_SECTION.description}
            </Text>
          </View>
          <View style={styles.ctaSectionPhoneWrap}>
            <PhoneMockup
              size="small"
              showShadow
              frameColor={themeColors.onSurface}
              screenBackgroundColor={themeColors.surface}
              placeholderBackgroundColor={themeColors.surfaceContainerLow}
            >
              {storyBridgeScreenshotSource ? (
                <Image
                  source={storyBridgeScreenshotSource}
                  style={styles.ctaSectionScreenshot}
                  contentFit="cover"
                />
              ) : (
                <MaterialCommunityIcons
                  name={STORY_BRIDGE_SECTION.icon}
                  size={iconSize.xl}
                  color={themeColors.primary}
                />
              )}
            </PhoneMockup>
          </View>
        </View>
      </View>

      {/* Feature CTA sections: alternating left/right layout (Flowbite-style); phone always visible. */}
      {FEATURE_CTA_SECTIONS.map((section, index) => {
        const isTextFirst = index % 2 === 0;
        const ctaSectionLayout = isWidthAtLeast(widthClass, "medium")
          ? isTextFirst
            ? "row"
            : "row-reverse"
          : "column";
        const screenshotSource = resolveSectionScreenshot(
          section.screenshot,
          colorScheme,
        );
        return (
          <View
            key={section.title}
            style={[
              styles.ctaSectionOuter,
              { backgroundColor: themeColors.surface },
            ]}
          >
            <View
              style={[
                styles.ctaSectionGrid,
                { flexDirection: ctaSectionLayout },
              ]}
            >
              <View
                style={[
                  styles.ctaSectionTextBlock,
                  styles.ctaSectionTextBlockCentered,
                ]}
              >
                <Text
                  style={[
                    styles.ctaSectionTitle,
                    styles.ctaSectionTitleCentered,
                    { color: themeColors.onSurface },
                  ]}
                >
                  {section.title}
                </Text>
                <Text
                  style={[
                    styles.ctaSectionBody,
                    isWidthAtLeast(widthClass, "medium") &&
                      styles.ctaSectionBodySm,
                    styles.ctaSectionBodyCentered,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  {section.description}
                </Text>
              </View>
              <View style={styles.ctaSectionPhoneWrap}>
                <PhoneMockup
                  size="small"
                  showShadow
                  frameColor={themeColors.onSurface}
                  screenBackgroundColor={themeColors.surface}
                  placeholderBackgroundColor={themeColors.surfaceContainerLow}
                >
                  {screenshotSource ? (
                    <Image
                      source={screenshotSource}
                      style={styles.ctaSectionScreenshot}
                      contentFit="cover"
                    />
                  ) : (
                    <MaterialCommunityIcons
                      name={section.icon}
                      size={iconSize.xl}
                      color={themeColors.primary}
                    />
                  )}
                </PhoneMockup>
              </View>
            </View>
          </View>
        );
      })}

      {/* Privacy & Pricing: Flowbite-style — headline + intro, then two blocks (Founding Explorers | Privacy) with CTAs. No image column. */}
      <View
        style={[
          styles.trustSectionOuter,
          { backgroundColor: themeColors.surfaceContainer },
        ]}
      >
        <View style={styles.trustSectionInner}>
          <View style={styles.trustMainCol}>
            <Text
              style={[
                styles.trustHeadline,
                isWidthAtLeast(widthClass, "medium") && styles.trustHeadlineSm,
                { color: themeColors.onSurface },
              ]}
            >
              Built on trust
            </Text>
            <Text
              style={[
                styles.trustIntro,
                isWidthAtLeast(widthClass, "medium") && styles.trustIntroSm,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              App Starter is open source and free to fork.
              {"\n"}
              Duplicate the template, rename branding, and ship your app.
              {"\n"}
              Supabase, Sentry, and Expo workflows are pre-wired.
              {"\n"}
              Add your schema and features in Phase 4 and beyond.
            </Text>
            <View
              style={[
                styles.trustBlocksRow,
                isWidthAtLeast(widthClass, "medium") &&
                  styles.trustBlocksRowFlex,
              ]}
            >
              {/* Fork and customize */}
              <View style={styles.trustBlock}>
                <MaterialCommunityIcons
                  name="star"
                  size={iconSize.lg}
                  color={themeColors.primary}
                  style={styles.trustBlockIcon}
                />
                <Text
                  style={[
                    styles.trustBlockTitle,
                    { color: themeColors.onSurface },
                  ]}
                >
                  Fork and customize freely
                </Text>
                <Text
                  style={[
                    styles.trustBlockBody,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  Clone the repo and rename branding in app.json and locales.
                  {"\n"}
                  Keep auth, settings, and CI as your foundation.
                  {"\n"}
                  Add your product schema and screens in Phase 4.
                </Text>
                <Button
                  variant="filled"
                  icon="arrow-right"
                  onPress={() => {
                    if (
                      Platform.OS === "web" &&
                      typeof document !== "undefined"
                    )
                      document.getElementById("get-the-app")?.scrollIntoView({
                        behavior: "smooth",
                      });
                  }}
                  style={styles.trustCtaPrimary}
                  contentStyle={styles.trustCtaContent}
                >
                  Get the template
                </Button>
              </View>
              {/* Privacy */}
              <View style={styles.trustBlock}>
                <MaterialCommunityIcons
                  name="shield-check"
                  size={iconSize.lg}
                  color={themeColors.primary}
                  style={styles.trustBlockIcon}
                />
                <Text
                  style={[
                    styles.trustBlockTitle,
                    { color: themeColors.onSurface },
                  ]}
                >
                  Built to respect your privacy
                </Text>
                <Text
                  style={[
                    styles.trustBlockBody,
                    { color: themeColors.onSurfaceVariant },
                  ]}
                >
                  We will never sell your location data.
                  {"\n"}
                  No ads. No tracking.
                  {"\n"}
                  Focus on your product, not boilerplate.
                </Text>
                <Button
                  variant="outlined"
                  onPress={() => router.push("/privacy" as any)}
                  style={styles.trustCtaOutlined}
                >
                  Read our privacy promise
                </Button>
              </View>
            </View>
          </View>
        </View>
      </View>

      {/* Get the app: Flowbite-style two-column section (copy + store buttons left, phone mockup right on desktop). */}
      <View
        style={[
          styles.getAppSectionOuter,
          { backgroundColor: themeColors.surface },
        ]}
        nativeID="get-the-app"
      >
        <View style={styles.getAppSectionInner}>
          <View
            style={[
              styles.getAppGrid,
              !isGetAppDesktop && styles.getAppGridStacked,
            ]}
          >
            <View
              style={[
                styles.getAppLeft,
                !isGetAppDesktop && styles.getAppLeftCentered,
              ]}
            >
              <Text
                style={[
                  styles.getAppTitle,
                  !isGetAppDesktop && styles.getAppTitleCentered,
                  { color: themeColors.onSurface },
                ]}
              >
                Get started with App Starter
              </Text>
              <Text
                style={[
                  styles.getAppBody,
                  isWidthAtLeast(widthClass, "medium") && styles.getAppBodySm,
                  !isGetAppDesktop && styles.getAppBodyCentered,
                  { color: themeColors.onSurfaceVariant },
                ]}
              >
                Clone the template, configure Supabase and EAS, then build your
                product on a proven foundation.
              </Text>
              <View
                style={[
                  styles.getAppStoreButtons,
                  !isGetAppDesktop && styles.getAppStoreButtonsCentered,
                ]}
              >
                <LandingStoreButton
                  store="apple"
                  url={APP_STORE_URL}
                  backgroundColor={themeColors.onSurface}
                  iconAndTextColor={themeColors.surface}
                />
                <View style={styles.playStoreColumn}>
                  <LandingStoreButton
                    store="google"
                    url={PLAY_STORE_URL}
                    disabled
                    accessibilityHint={tCommon.playStoreComingSoon}
                    backgroundColor={themeColors.onSurface}
                    iconAndTextColor={themeColors.surface}
                  />
                  <Text
                    style={[
                      styles.playStoreComingSoonNote,
                      { color: themeColors.onSurfaceVariant },
                    ]}
                  >
                    {tCommon.playStoreComingSoon}
                  </Text>
                </View>
              </View>
            </View>
            {/* Phone mockup: right column on desktop; below copy on small screens (stacked). */}
            <View style={styles.getAppRight}>
              <View style={styles.getAppPhoneWrap}>
                <PhoneMockup
                  size="large"
                  showShadow
                  frameColor={themeColors.onSurface}
                  screenBackgroundColor={themeColors.surface}
                  placeholderBackgroundColor={themeColors.surfaceContainerLow}
                >
                  {getAppScreenshotSource ? (
                    <Image
                      source={getAppScreenshotSource}
                      style={styles.heroScreenshot}
                      contentFit="cover"
                    />
                  ) : (
                    <MaterialCommunityIcons
                      name="cellphone"
                      size={iconSize.xl}
                      color={themeColors.onSurfaceVariant}
                    />
                  )}
                </PhoneMockup>
              </View>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: spacing.xxxl },
  hero: {
    alignItems: "center",
    paddingVertical: spacing.xl,
  },
  heroTextBlock: {
    // Stretch to full width so textAlign: center centers lines across the viewport (Flowbite text-center).
    alignSelf: "stretch",
    alignItems: "center",
    marginBottom: spacing.lg,
  },
  /** Hero h1: M3 display scale (landing.heroTitle*). */
  heroTitleSmall: {
    ...typography[typography.landing.heroTitleSmall],
    textAlign: "center",
    marginBottom: spacing.sm,
  },
  heroTitle: {
    ...typography[typography.landing.heroTitle],
    textAlign: "center",
    marginBottom: spacing.sm,
  },
  heroTitleLg: {
    ...typography[typography.landing.heroTitleLg],
    textAlign: "center",
    marginBottom: spacing.sm,
  },
  /** Hero paragraph: M3 bodyLg / bodyLargeLg (landing.heroSubtitle*). */
  heroSubtitle: {
    ...typography[typography.landing.heroSubtitle],
    textAlign: "center",
    alignSelf: "stretch",
    marginTop: spacing.sm,
    marginBottom: spacing.xxl,
  },
  heroSubtitleLg: typography[typography.landing.heroSubtitleLg],
  heroCtas: {
    flexDirection: "row",
    flexWrap: "wrap",
    // Keep badge rows top-aligned so Play's extra note does not stretch App badge height.
    alignItems: "flex-start",
    justifyContent: "center",
    gap: spacing.md,
    maxWidth: containerWidth.xs,
    marginBottom: spacing.lg,
  },
  /** Hero CTAs: Play Store column matches App Store `fillWidth` sibling; centers note under badge. */
  playStoreColumnHero: {
    flex: 1,
    alignItems: "center",
    minWidth: layout.minButtonWidth,
  },
  /** Get the app row: stack note under Play badge without growing the row. */
  playStoreColumn: {
    alignItems: "center",
  },
  playStoreComingSoonNote: {
    ...typography.labelSmall,
    marginTop: spacing.xs,
    textAlign: "center",
  },
  phoneMockupWrap: {
    marginVertical: spacing.xl,
    alignItems: "center",
  },
  /** Hero phone mockup screenshot; fills screen area with cover fit (same idea as ctaSectionScreenshot). */
  heroScreenshot: {
    width: "100%",
    height: "100%",
  },
  socialProof: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.lg,
    marginTop: spacing.md,
  },
  avatarStack: {
    flexDirection: "row",
    alignItems: "center",
  },
  avatarCircle: {
    width: iconSize.lg,
    height: iconSize.lg,
    borderRadius: borderRadius.lg,
    borderWidth: layout.hairlineWidth * 2,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarCircleOverlap: {
    marginLeft: -borderRadius.md,
  },
  socialProofDivider: {
    width: components.divider.thickness,
    height: iconSize.lg,
  },
  ratingBlock: {
    alignItems: "center",
  },
  starsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: layout.listSegmentGap,
  },
  ratingValue: {
    ...typography.bodyMedium,
    marginLeft: spacing.xs,
  },
  ratingLabel: {
    ...typography.bodySmall,
    marginTop: spacing.xs,
  },
  ratingLabelBold: {
    ...typography.titleSmall,
  },
  /** Feature CTA section: full-width background (Flowbite section bg); extra horizontal padding so text isn't cramped. */
  ctaSectionOuter: {
    marginHorizontal: -layout.contentHorizontalPaddingMin,
    paddingVertical: spacing.lg,
    paddingHorizontal: layout.contentHorizontalPaddingMin,
    ...(Platform.OS === "web" && {
      paddingVertical: spacing.xxl,
      paddingHorizontal: spacing.xl,
    }),
  },
  /** Two-column grid; content-centered so text + phone sit as a balanced group on the page. */
  ctaSectionGrid: {
    maxWidth: containerWidth.lg,
    width: "100%",
    alignSelf: "center",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.lg,
    ...(Platform.OS === "web" && { gap: spacing.xxxl }),
  },
  /** Text block: fixed max width for readability; no flex so the whole row can be centered. */
  ctaSectionTextBlock: {
    minWidth: 0,
    maxWidth: layout.ctaCopyMaxWidth,
  },
  /** On small screens, center the text block content. */
  ctaSectionTextBlockCentered: {
    alignItems: "center",
    alignSelf: "center",
  },
  /** Feature CTA h2: M3 displaySmallExtraBoldTight (landing.ctaTitle). */
  ctaSectionTitle: {
    ...typography[typography.landing.ctaTitle],
    marginBottom: spacing.md,
  },
  /** Feature CTA paragraph: M3 bodyLarge + bodyLargeLg at sm (landing.sectionIntro*). */
  ctaSectionBody: typography[typography.landing.sectionIntro],
  ctaSectionBodySm: typography[typography.landing.sectionIntroSm],
  ctaSectionTitleCentered: {
    textAlign: "center",
  },
  ctaSectionBodyCentered: {
    textAlign: "center",
  },
  /** Phone mockup container; always visible (no hidden on small screens). */
  ctaSectionPhoneWrap: {
    alignItems: "center",
    justifyContent: "center",
  },
  /** Screenshot image inside feature CTA phone mockup; fills the screen area with cover fit. */
  ctaSectionScreenshot: {
    width: "100%",
    height: "100%",
  },
  /** Privacy & Pricing: Flowbite-style section (py-8 lg:py-16, max-w-screen-xl; left col content, no image col). */
  trustSectionOuter: {
    marginHorizontal: -layout.contentHorizontalPaddingMin,
    paddingVertical: spacing.lg,
    paddingHorizontal: layout.contentHorizontalPaddingMin,
    ...(Platform.OS === "web" && {
      paddingVertical: spacing.xxl,
      paddingHorizontal: spacing.xl,
    }),
  },
  /** Inner: single column, centered like ctaSectionGrid (max-w-screen-xl, alignSelf center). */
  trustSectionInner: {
    maxWidth: containerWidth.lg,
    width: "100%",
    alignSelf: "center",
    alignItems: "center",
    gap: spacing.lg,
    ...(Platform.OS === "web" && { gap: spacing.xxl }),
  },
  /** Main content column: centered on page; max width so multi-line text blocks sit centered. */
  trustMainCol: {
    flex: 1,
    minWidth: 0,
    width: "100%",
    alignItems: "center",
    maxWidth: layout.sectionHeaderMaxWidth,
  },
  /** Trust section headline: M3 headlineLargeEmphasized (landing.trustHeadline*). */
  trustHeadline: {
    ...typography[typography.landing.trustHeadline],
    textAlign: "center",
    marginBottom: spacing.md,
  },
  trustHeadlineSm: typography[typography.landing.trustHeadlineSm],
  /** Intro paragraph: M3 bodyLarge + bodyLargeLg at sm (landing.sectionIntro*). */
  trustIntro: {
    ...typography[typography.landing.sectionIntro],
    textAlign: "center",
    marginBottom: spacing.lg,
    ...(Platform.OS === "web" && {
      marginBottom: spacing.xxl,
    }),
  },
  trustIntroSm: typography[typography.landing.sectionIntroSm],
  /** Two blocks row: stacked on small, side-by-side on sm; centered like Feature CTA content. */
  trustBlocksRow: {
    flexDirection: "column",
    gap: spacing.lg,
    alignSelf: "center",
    width: "100%",
    ...(Platform.OS === "web" && { gap: spacing.xxl }),
  },
  trustBlocksRowFlex: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  /** Single block (Founding Explorers or Privacy): icon, title, body, CTA; text centered. */
  trustBlock: {
    flex: 1,
    minWidth: 0,
    alignItems: "center",
    ...(Platform.OS === "web" && { minWidth: layout.trustBlockMinWidth }),
  },
  trustBlockIcon: {
    marginBottom: spacing.sm,
  },
  /** Block h3: M3 titleLargeEmphasized (landing.featureTitle). */
  trustBlockTitle: {
    ...typography[typography.landing.featureTitle],
    textAlign: "center",
    marginBottom: spacing.sm,
  },
  /** Block body: M3 bodyLarge (landing.cardBody). */
  trustBlockBody: {
    ...typography[typography.landing.cardBody],
    textAlign: "center",
    marginBottom: spacing.md,
  },
  /** Primary CTA (Get early access): filled button. */
  trustCtaPrimary: {
    alignSelf: "center",
  },
  /** Outline CTA (Read our privacy promise). */
  trustCtaOutlined: {
    alignSelf: "center",
  },
  /** Icon on the right (Paper Button contentStyle). */
  trustCtaContent: {
    flexDirection: "row-reverse",
  },
  /** Story bridge: full-width section wrapper, aligned with CTA section spacing rhythm. */
  storyBridgeOuter: {
    marginHorizontal: -layout.contentHorizontalPaddingMin,
    paddingVertical: spacing.lg,
    paddingHorizontal: layout.contentHorizontalPaddingMin,
    ...(Platform.OS === "web" && {
      paddingVertical: spacing.xxl,
      paddingHorizontal: spacing.xl,
    }),
  },
  /** Story bridge inner grid mirrors CTA layout so text and visual feel like one section family. */
  storyBridgeInner: {
    maxWidth: containerWidth.lg,
    width: "100%",
    alignSelf: "center",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.lg,
    ...(Platform.OS === "web" && { gap: spacing.xxxl }),
  },
  /** Story bridge: M3 displaySmallExtraBoldTight (landing.ctaTitle). */
  storyBridgeTitle: {
    ...typography[typography.landing.ctaTitle],
    textAlign: "center",
    maxWidth: layout.sectionHeaderMaxWidth,
  },
  /** Section intro style: M3 bodyLarge + bodyLargeLg at sm (landing.sectionIntro*). */
  storyBridgeText: {
    ...typography[typography.landing.sectionIntro],
    textAlign: "center",
    marginTop: spacing.sm,
    maxWidth: layout.sectionHeaderMaxWidth,
  },
  section: { gap: spacing.lg },
  sectionHeader: {
    alignSelf: "center",
    alignItems: "center",
  },
  /** Section h2: M3 headlineLargeEmphasized (landing.sectionTitle*). */
  sectionTitle: {
    ...typography[typography.landing.sectionTitle],
    textAlign: "center",
  },
  sectionTitleSm: typography[typography.landing.sectionTitleSm],
  /** Section paragraph: M3 bodyLarge + bodyLargeLg at sm (landing.sectionIntro*); color onSurfaceVariant. */
  sectionSubtitle: {
    ...typography[typography.landing.sectionIntro],
    textAlign: "center",
    marginTop: spacing.sm,
  },
  sectionSubtitleSm: typography[typography.landing.sectionIntroSm],
  /** Single rounded container (Flowbite p-4 sm:p-12, bg-gray-50; marginTop set per breakpoint mt-8 lg:mt-16). */
  featureBox: {
    padding: spacing.lg,
    borderRadius: borderRadius.md,
    ...(Platform.OS === "web" && {
      paddingVertical: spacing.xxl,
      paddingHorizontal: spacing.xl,
    }),
  },
  /** Grid container: column of rows (Flowbite gap-8 sm:gap-12). */
  featureGrid: {
    flexDirection: "column",
    gap: spacing.lg,
    ...(Platform.OS === "web" && { gap: spacing.xxl }),
  },
  /** One row of the grid at lg: 2 feature items side by side (Flowbite lg:grid-cols-2). */
  featureGridRow: {
    flexDirection: "row",
    gap: spacing.lg,
    ...(Platform.OS === "web" && { gap: spacing.xxl }),
  },
  /** One feature: horizontal row with icon circle (left) and text block (Flowbite sm:flex-row). */
  featureRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.md,
    ...(Platform.OS === "web" && { gap: spacing.lg }),
  },
  /** Two-col layout: each feature takes equal half of the row. */
  featureRowFlex: { flex: 1, minWidth: 0 },
  /** One-col layout: feature item full width in the column. */
  featureItemFullWidth: { alignSelf: "stretch" },
  /** Circular icon container (Flowbite w-16 h-16); size from layout.featureIconCircleSize. */
  featureIconCircle: {
    width: layout.featureIconCircleSize,
    height: layout.featureIconCircleSize,
    borderRadius: layout.featureIconCircleSize / 2,
    alignItems: "center",
    justifyContent: "center",
    ...(Platform.OS === "web" && {
      width: layout.featureIconCircleSize + spacing.sm,
      height: layout.featureIconCircleSize + spacing.sm,
      borderRadius: (layout.featureIconCircleSize + spacing.sm) / 2,
    }),
  },
  featureTextBlock: { flex: 1, minWidth: 0 },
  /** Feature card h3: M3 titleLargeEmphasized + headlineSmallEmphasized at sm (landing.featureTitle*). */
  featureTitle: typography[typography.landing.featureTitle],
  featureTitleSm: typography[typography.landing.featureTitleSm],
  featureDescription: {
    ...typography[typography.landing.cardBody],
    marginTop: spacing.xs,
  },
  /** Get the app section: full-width background; extra horizontal padding so text isn't cramped. */
  getAppSectionOuter: {
    marginHorizontal: -layout.contentHorizontalPaddingMin,
    paddingVertical: spacing.lg,
    paddingHorizontal: layout.contentHorizontalPaddingMin,
    ...(Platform.OS === "web" && {
      paddingVertical: spacing.xxl,
      paddingHorizontal: spacing.xl,
    }),
  },
  /** Inner container: max-width to align with navbar/footer (Flowbite max-w-screen-xl). */
  getAppSectionInner: {
    maxWidth: containerWidth.lg,
    width: "100%",
    alignSelf: "center",
  },
  /** Two-column grid on desktop; content-centered so copy + phone sit as a balanced group. */
  getAppGrid: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xl,
    ...(Platform.OS === "web" && { gap: spacing.xxxl }),
  },
  getAppGridStacked: {
    flexDirection: "column",
  },
  /** Left column: copy + store buttons; max width for readability; no flex so row can be centered. */
  getAppLeft: {
    minWidth: 0,
    maxWidth: layout.ctaCopyMaxWidth,
  },
  /** On small screens, center the get-app copy. */
  getAppLeftCentered: {
    alignItems: "center",
    alignSelf: "center",
  },
  /** Get the app section title: M3 displaySmallExtraBoldTight (landing.getAppTitle). */
  getAppTitle: {
    ...typography[typography.landing.getAppTitle],
    marginBottom: spacing.md,
  },
  getAppTitleCentered: {
    textAlign: "center",
  },
  /** Get the app body: M3 bodyLarge + bodyLargeLg at sm (landing.sectionIntro*). */
  getAppBody: {
    ...typography[typography.landing.sectionIntro],
    marginBottom: spacing.lg,
  },
  getAppBodySm: typography[typography.landing.sectionIntroSm],
  getAppBodyCentered: {
    textAlign: "center",
  },
  getAppStoreButtons: {
    flexDirection: "row",
    flexWrap: "wrap",
    // Keep badges equal-height; only Play column grows with the "Coming soon" note.
    alignItems: "flex-start",
    gap: spacing.md,
  },
  /** On small screens, match hero CTAs: same max width and centering (Flowbite-style). */
  getAppStoreButtonsCentered: {
    alignSelf: "center",
    justifyContent: "center",
    maxWidth: containerWidth.xs,
  },
  getAppRight: {
    alignItems: "center",
    justifyContent: "center",
    minWidth: 0,
  },
  getAppPhoneWrap: {
    alignItems: "center",
    justifyContent: "center",
  },
});
