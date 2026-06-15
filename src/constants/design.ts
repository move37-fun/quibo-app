/**
 * Design Constants
 *
 * Complete Material Design 3 design tokens and system constants for the app.
 * Provides typography scales, spacing, border radius, elevation, component styles,
 * and helper functions for consistent design throughout the app.
 *
 * Includes:
 * - Typography scale (display, headline, title, label, body)
 * - Spacing scale (8dp grid system)
 * - Border radius values
 * - Elevation shadows
 * - Component style presets (buttons, cards, inputs, chips, etc.)
 * - Animation durations
 * - Icon sizes
 * - Container widths (responsive)
 * - Helper functions for responsive design
 *
 * References:
 * - Material Design 3: https://m3.material.io/
 * - Typography: https://m3.material.io/styles/typography
 * - Spacing: https://m3.material.io/foundations/layout
 * - Elevation: https://m3.material.io/styles/elevation
 * - Motion (easing & duration): https://m3.material.io/styles/motion/easing-and-duration/tokens-specs
 *
 * For M3 naming/structure alignment (md.sys.typescale, md.sys.shape, etc.),
 * use the token layer: import { getMdSysTokens, md } from "./tokens".
 */

import { Easing, Platform, TextStyle, ViewStyle } from "react-native";
import { theme } from "./theme";

// ======================================================
// TYPOGRAPHY SCALE (Material Design 3)
// ======================================================

export const typography = {
  // Display (Large titles, hero text)
  displayLarge: {
    fontFamily: "Roboto_300Light",
    fontSize: 57,
    lineHeight: 64,
    fontWeight: "400",
    letterSpacing: -0.25,
  } as TextStyle,

  displayMedium: {
    fontFamily: "Roboto_300Light",
    fontSize: 45,
    lineHeight: 52,
    fontWeight: "400",
    letterSpacing: 0,
  } as TextStyle,

  displaySmall: {
    fontFamily: "Roboto_300Light",
    fontSize: 36,
    lineHeight: 44,
    fontWeight: "400",
    letterSpacing: 0,
  } as TextStyle,

  // Headline (Section headers)
  headlineLarge: {
    fontFamily: "Roboto_400Regular",
    fontSize: 32,
    lineHeight: 40,
    fontWeight: "400",
    letterSpacing: 0,
  } as TextStyle,

  headlineMedium: {
    fontFamily: "Roboto_400Regular",
    fontSize: 28,
    lineHeight: 36,
    fontWeight: "400",
    letterSpacing: 0,
  } as TextStyle,

  headlineSmall: {
    fontFamily: "Roboto_400Regular",
    fontSize: 24,
    lineHeight: 32,
    fontWeight: "400",
    letterSpacing: 0,
  } as TextStyle,

  // Title (Subsection headers, card titles)
  titleLarge: {
    fontFamily: "Roboto_400Regular",
    fontSize: 22,
    lineHeight: 28,
    fontWeight: "400",
    letterSpacing: 0,
  } as TextStyle,

  titleMedium: {
    fontFamily: "Roboto_500Medium",
    fontSize: 16,
    lineHeight: 24,
    fontWeight: "500",
    letterSpacing: 0.15,
  } as TextStyle,

  titleSmall: {
    fontFamily: "Roboto_500Medium",
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "500",
    letterSpacing: 0.1,
  } as TextStyle,

  // Label (Button text, navigation)
  labelLarge: {
    fontFamily: "Roboto_500Medium",
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "500",
    letterSpacing: 0.1,
  } as TextStyle,

  labelMedium: {
    fontFamily: "Roboto_500Medium",
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "500",
    letterSpacing: 0.5,
  } as TextStyle,

  labelSmall: {
    fontFamily: "Roboto_500Medium",
    fontSize: 11,
    lineHeight: 16,
    fontWeight: "500",
    letterSpacing: 0.5,
  } as TextStyle,

  // Body (Main content text)
  bodyLarge: {
    fontFamily: "Roboto_400Regular",
    fontSize: 16,
    lineHeight: 24,
    fontWeight: "400",
    letterSpacing: 0.5,
  } as TextStyle,

  bodyMedium: {
    fontFamily: "Roboto_400Regular",
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "400",
    letterSpacing: 0.25,
  } as TextStyle,

  bodySmall: {
    fontFamily: "Roboto_400Regular",
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "400",
    letterSpacing: 0.4,
  } as TextStyle,

  // ========== M3 Emphasized typescale (Material 3 Expressive API)
  // Same sizes as base typescale, with emphasized weight (700). Use for section titles, feature titles, etc.
  displayLargeEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 57,
    lineHeight: 64,
    fontWeight: "700",
    letterSpacing: -0.25,
  } as TextStyle,
  displayMediumEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 45,
    lineHeight: 52,
    fontWeight: "700",
    letterSpacing: 0,
  } as TextStyle,
  displaySmallEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 36,
    lineHeight: 44,
    fontWeight: "700",
    letterSpacing: 0,
  } as TextStyle,
  headlineLargeEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 32,
    lineHeight: 40,
    fontWeight: "700",
    letterSpacing: 0,
  } as TextStyle,
  headlineMediumEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 28,
    lineHeight: 36,
    fontWeight: "700",
    letterSpacing: 0,
  } as TextStyle,
  headlineSmallEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 24,
    lineHeight: 32,
    fontWeight: "700",
    letterSpacing: 0,
  } as TextStyle,
  titleLargeEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 22,
    lineHeight: 28,
    fontWeight: "700",
    letterSpacing: 0,
  } as TextStyle,
  titleMediumEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 16,
    lineHeight: 24,
    fontWeight: "700",
    letterSpacing: 0.15,
  } as TextStyle,
  titleSmallEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "700",
    letterSpacing: 0.1,
  } as TextStyle,
  bodyLargeEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 16,
    lineHeight: 24,
    fontWeight: "700",
    letterSpacing: 0.5,
  } as TextStyle,
  bodyMediumEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "700",
    letterSpacing: 0.25,
  } as TextStyle,
  bodySmallEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "700",
    letterSpacing: 0.4,
  } as TextStyle,
  labelLargeEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "700",
    letterSpacing: 0.1,
  } as TextStyle,
  labelMediumEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "700",
    letterSpacing: 0.5,
  } as TextStyle,
  labelSmallEmphasized: {
    fontFamily: "Roboto_700Bold",
    fontSize: 11,
    lineHeight: 16,
    fontWeight: "700",
    letterSpacing: 0.5,
  } as TextStyle,
  // Weight variants for landing/status pages (avoid ad-hoc fontWeight in components)
  /** Display large, extra-bold (e.g. 404 code). Same scale as displayLarge, heavier weight. */
  displayLargeExtraBold: {
    fontFamily: "Roboto_700Bold",
    fontSize: 57,
    lineHeight: 64,
    fontWeight: "800",
    letterSpacing: -1,
  } as TextStyle,
  /** Display small, extra-bold (e.g. landing hero title). Flowbite font-extrabold equivalent. */
  displaySmallExtraBold: {
    fontFamily: "Roboto_700Bold",
    fontSize: 36,
    lineHeight: 44,
    fontWeight: "800",
    letterSpacing: 0,
  } as TextStyle,
  /** Headline large, extra-bold (e.g. landing section headlines on desktop). */
  headlineLargeExtraBold: {
    fontFamily: "Roboto_700Bold",
    fontSize: 32,
    lineHeight: 40,
    fontWeight: "800",
    letterSpacing: 0,
  } as TextStyle,
  /** Headline medium, extra-bold (e.g. landing section headlines). */
  headlineMediumExtraBold: {
    fontFamily: "Roboto_700Bold",
    fontSize: 28,
    lineHeight: 36,
    fontWeight: "800",
    letterSpacing: 0,
  } as TextStyle,
  /** Headline small, extra-bold (e.g. landing CTA and bridge titles). */
  headlineSmallExtraBold: {
    fontFamily: "Roboto_700Bold",
    fontSize: 24,
    lineHeight: 32,
    fontWeight: "800",
    letterSpacing: 0,
  } as TextStyle,
  /** Display medium, extra-bold (e.g. landing hero title at md breakpoint). */
  displayMediumExtraBold: {
    fontFamily: "Roboto_700Bold",
    fontSize: 48,
    lineHeight: 52,
    fontWeight: "800",
    letterSpacing: 0,
  } as TextStyle,
  /** Display large, extra-bold for hero (60px; lg breakpoint). M3 display large is 57. */
  displayLargeHeroExtraBold: {
    fontFamily: "Roboto_700Bold",
    fontSize: 60,
    lineHeight: 64,
    fontWeight: "800",
    letterSpacing: 0,
  } as TextStyle,
  /** Body large, larger size (20px). Flowbite sm:text-xl; section intro and hero subtitle at lg. */
  bodyLargeLg: {
    fontFamily: "Roboto_400Regular",
    fontSize: 20,
    lineHeight: 30,
    fontWeight: "400",
    letterSpacing: 0.5,
  } as TextStyle,
  /** Body between body and title size (18px). Hero subtitle base. */
  bodyLg: {
    fontFamily: "Roboto_400Regular",
    fontSize: 18,
    lineHeight: 28,
    fontWeight: "400",
    letterSpacing: 0.5,
  } as TextStyle,
  /** Title large, bold (20px). Feature/block card title on landing. */
  titleLargeBold: {
    fontFamily: "Roboto_700Bold",
    fontSize: 20,
    lineHeight: 28,
    fontWeight: "700",
    letterSpacing: 0,
  } as TextStyle,
  /** Display small extra-bold with tight line height and tracking (CTA/get app section title). */
  displaySmallExtraBoldTight: {
    fontFamily: "Roboto_700Bold",
    fontSize: 36,
    lineHeight: 40,
    fontWeight: "800",
    letterSpacing: -0.25,
  } as TextStyle,
  /** Headline medium, bold (e.g. status page titles). */
  headlineMediumBold: {
    fontFamily: "Roboto_700Bold",
    fontSize: 28,
    lineHeight: 36,
    fontWeight: "700",
    letterSpacing: 0,
  } as TextStyle,
  /** Body large, light weight (e.g. status page descriptions). */
  bodyLargeLight: {
    fontFamily: "Roboto_300Light",
    fontSize: 16,
    lineHeight: 24,
    fontWeight: "300",
    letterSpacing: 0.5,
  } as TextStyle,

  // ========== Landing typography (M3-based) ==========
  /**
   * Landing and web pages use the same M3 typography scale above; this map assigns
   * semantic roles to tokens so one place controls "section title", "card body", etc.
   * Section/trust/feature use M3 Emphasized tokens; hero and CTA use ExtraBold for stronger punch.
   * Body: use bodyLarge (section intro, card body, web page body) and bodyMedium (web secondary).
   * Color for intro/card body: themeColors.onSurfaceVariant.
   */
  landing: {
    heroTitleSmall: "displaySmallExtraBold" as const,
    heroTitle: "displayMediumExtraBold" as const,
    heroTitleLg: "displayLargeHeroExtraBold" as const,
    heroSubtitle: "bodyLg" as const,
    heroSubtitleLg: "bodyLargeLg" as const,
    sectionTitle: "headlineLargeEmphasized" as const,
    sectionTitleSm: "headlineLargeEmphasized" as const,
    sectionIntro: "bodyLarge" as const,
    sectionIntroSm: "bodyLargeLg" as const,
    cardBody: "bodyLarge" as const,
    featureTitle: "titleLargeEmphasized" as const,
    featureTitleSm: "headlineSmallEmphasized" as const,
    ctaTitle: "displaySmallExtraBoldTight" as const,
    trustHeadline: "headlineLargeEmphasized" as const,
    trustHeadlineSm: "headlineLargeEmphasized" as const,
    getAppTitle: "displaySmallExtraBoldTight" as const,
  },
};

// ======================================================
// SPACING SCALE (Material Design 8dp Grid)
// ======================================================

export const spacing = {
  /** No spacing (use for reset/override instead of magic 0). Aligns with borderRadius.none. */
  none: 0,
  xs: 4, // Extra small spacing
  sm: 8, // Small spacing
  md: 16, // Medium spacing (base unit)
  lg: 24, // Large spacing
  xl: 32, // Extra large spacing
  xxl: 40, // Double extra large spacing
  xxxl: 48, // Triple extra large spacing
};

// ======================================================
// LAYOUT CONSTANTS (Standardized App Layout)
// ======================================================

/**
 * Standardized layout spacing for consistent app-wide spacing
 * These values ensure uniform spacing between navigation bar, content, and bottom navigation
 */
export const layout = {
  // Standard spacing after Appbar.Header/NavigationBar
  // This creates consistent spacing between the app bar and content across all pages
  contentTopSpacing: spacing.sm, // 8px - consistent spacing after app bar

  // Standard spacing before NavigationBar
  // This is added to bottomNavHeight to create consistent bottom padding
  contentBottomSpacing: spacing.sm, // 8px - consistent spacing before bottom nav

  // Standard spacing between NavigationBar and DockedToolbar
  // Set to 0 so bars stack without a gap
  actionBarOffset: 0,

  // Standard spacing between major content sections
  sectionSpacing: spacing.md, // 16px - spacing between sections (e.g., search bar and filters)

  // Standard spacing between related elements (e.g., search bar and filter button)
  elementSpacing: spacing.sm, // 8px - spacing between related UI elements

  // Minimum horizontal padding for page content (react-native-safe-area-context "maximum" edge).
  // Use with SafeAreaView edges={{ left: 'maximum', right: 'maximum' }} and
  // style={{ paddingLeft: this, paddingRight: this }} so padding = max(safe area, 16px).
  contentHorizontalPaddingMin: spacing.md, // 16px

  // Standard spacing for card/list items
  itemSpacing: spacing.sm, // 8px - spacing between list/card items

  // Guide detail & place detail: spacing between sections and title-to-content
  // Use these for consistent section layout on GuideScreen and PlaceScreen
  detailSectionSpacing: spacing.lg, // 24px - gap between sections (and above first section)
  detailSectionTitleMarginBottom: spacing.md, // 16px - margin between section title and content

  // Search bar: compact height to match icon button (Material 48dp touch target)
  searchBarHeightCompact: 48,
  /** Gap between search bar and map controls column (navigate tab). */
  gapSearchBarToMapControlsColumn: spacing.md,
  /** Gap between MapLayer and Reset North in the map controls column (navigate tab). */
  gapSearchBarToMapControls: spacing.sm,
  /** Map controls column: right edge from screen right (navigate tab). Column center = this + touchTargetMinSize/2; my-location FAB uses that center to align. */
  mapControlsColumnRight: spacing.md, // same as contentHorizontalPaddingMin; single name for map-controls alignment
  // Modal / app bar height (e.g. filter modal app bar)
  appBarHeight: 64,

  /** Landing page: fixed navbar approximate height (for spacer below it on web). */
  landingNavbarHeight: 56,

  /** Landing footer: min width for each link column (3-col grid). */
  footerLinkColumnMinWidth: 120,

  /** Landing feature grid: icon circle size (Flowbite w-16 h-16). */
  featureIconCircleSize: 64,

  /** Landing section header max width (Flowbite max-w-3xl = 768px). */
  sectionHeaderMaxWidth: 768,

  /** Min width for trust section blocks (Founding Explorers, Privacy) on web. */
  trustBlockMinWidth: 240,

  /** Horizontal logo (wordmark) width in navbar/footer. */
  horizontalLogoWidth: 120,

  /** Max width for CTA copy (text + phone mockup sections) for readable line length (~65ch). */
  ctaCopyMaxWidth: 520,

  // Explore: row heights so skeleton/placeholders match real cards (single source of truth)
  // Card view: GuideCard cover (200) + content; keep in sync with GuideCard.coverWrapper + content
  exploreCardViewRowHeight: 292,
  // List view: content-only row; keep in sync with GuideCard list view (listContainer + listContent)
  exploreListViewRowHeight: 96,

  // Guide Detail: cover/gallery height so skeleton and real content stay in sync
  guideDetailCoverHeight: 300,

  // Place detail: cover carousel and map placeholder height (single source of truth)
  placeDetailCoverHeight: 300,

  // GuideCard cover height (card view); keep in sync with GuideCard coverWrapper
  guideCardCoverHeight: 200,

  // Map popup / place preview min/max width (WebMapView, GuideDetailMapView)
  mapPopupMinWidth: 260,
  mapPopupMaxWidth: 320,

  // Narrow content max width (e.g. email verification)
  contentMaxWidthNarrow: 480,

  // Share dialog preview image size
  sharePreviewSize: 200,

  // Reused for circular image size (e.g. guide stops manager)
  onboardingImageSize: 160,

  // Compass: full compass circle (arrow + N indicator) and info card
  compassDialSize: 200,
  /** Diameter of main compass view (arrow + north indicator). */
  compassSize: 320,
  /** Min width for compass info card (destination name, distance pill). */
  compassInfoCardMinWidth: 200,
  /** Navigation arrow icon size on compass (points to destination). */
  compassArrowIconSize: 180,

  /** 1px – hairline divider / minimal visible size (e.g. tab divider). */
  hairlineWidth: 1,

  // M3 touch target minimum (buttons, list rows)
  touchTargetMinSize: 48,

  /** M3 extended FAB height (icon + label). */
  extendedFabHeight: 56,

  /** Gap between main FAB and first extended FAB in FAB menu (12dp; matches borderRadius.md). */
  fabMenuGapAboveMain: 12,

  /** Gap between segments in a segmented list (M3 2dp). */
  listSegmentGap: 2,

  // Guide screen: map section height
  guideMapHeight: 400,

  // Text area minimum height (e.g. bio field)
  textAreaMinHeight: 120,

  // Place card (carousel item)
  placeCardGalleryHeight: 180,
  placeCardMinHeight: 100,
  /** Manage stops row thumbnail size (square, rounded). */
  stopListImageSize: 40,
  /** Place thumbnail / small image size in manager list. */
  placeThumbSize: 120,
  /** Max height for place card row in guide stops manager (compact). */
  placeCardRowMaxHeight: 110,

  // Translation card height (list item)
  translationCardHeight: 128,

  // Min width for secondary actions (e.g. Load more button)
  minButtonWidth: 160,

  /** Place list color picker: diameter of each circular color chip (create/edit list form). */
  placeListColorChipSize: 40,
};

// ======================================================
// PLACE LIST PALETTE (design tokens for place list colors)
// ======================================================
// Keys match place_lists.color_key (DB). Order is logical by hue (rainbow).
// Used by src/lib/place-lists.ts and create/edit list forms.
// M3 theme tokens (secondaryContainer, onSecondaryContainer, primary/tertiary containers
// for light and dark) from Material Theme Builder exports live in place-list-themes.ts.

/** Place list color keys: primary (app brand) first, then hue order (orange → red). Keys match place_lists.color_key. */
export const PLACE_LIST_PALETTE_ORDER = [
  "primary",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "indigo",
  "purple",
  "pink",
  "red",
] as const;

export type PlaceListPaletteKey = (typeof PLACE_LIST_PALETTE_ORDER)[number];

/** Hex colors for place list pins and chips (vivid, readable on light and dark). primary = app theme primary (light). */
export const PLACE_LIST_PALETTE_HEX: Record<PlaceListPaletteKey, string> = {
  primary: "#4F46D2",  // app primary (light) — matches theme.ts
  orange: "#f77f00",   // vivid-tangerine
  amber: "#ffd23f",    // golden-pollen
  green: "#84cc16",    // yellow-green
  teal: "#3bceac",     // turquoise
  blue: "#0cc0df",     // sky-surge
  indigo: "#4361ee",   // electric-sapphire
  purple: "#7c3aed",   // blue-violet
  pink: "#73186c",     // royal-plum
  red: "#ee4266",      // watermelon
};

// ======================================================
// BORDER RADIUS (Material Design)
// ======================================================

export const borderRadius = {
  none: 0,
  xs: 4, // Extra small (chips, small buttons)
  sm: 8, // Small (buttons, inputs)
  md: 12, // Medium (cards)
  lg: 16, // Large (sheets, dialogs)
  xl: 28, // Extra large (legacy FAB circle)
  full: 999, // Fully rounded (avatars, pills)
};

/** Border radius for app FABs (rounded rectangle). Not used for my-location FAB (uses shape="circle"). */
export const FAB_BORDER_RADIUS = borderRadius.lg;

// ======================================================
// ELEVATION (Material Design Shadows)
// ======================================================

type WebShadowStyle = ViewStyle & { boxShadow?: string };

function createElevationShadow(
  offsetY: number,
  blur: number,
  opacity: number,
  elevationValue: number,
): WebShadowStyle {
  if (Platform.OS === "web") {
    const boxShadow =
      offsetY === 0 && blur === 0
        ? "none"
        : `0px ${offsetY}px ${blur}px rgba(0,0,0,${opacity})`;
    return { boxShadow, elevation: elevationValue };
  }

  return {
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: offsetY },
    shadowOpacity: opacity,
    shadowRadius: blur,
    elevation: elevationValue,
  };
}

export const elevation = {
  level0: createElevationShadow(0, 0, 0, 0),

  level1: createElevationShadow(1, 3, 0.05, 1),

  level2: createElevationShadow(1, 4, 0.08, 2),

  level3: createElevationShadow(4, 8, 0.1, 3),

  level4: createElevationShadow(6, 12, 0.12, 4),

  level5: createElevationShadow(8, 16, 0.15, 5),

  /** Dark mode: light shadow so elevated surfaces (e.g. phone mockup) are visible on dark backgrounds. Same offset/radius as level5. */
  darkModeLevel5:
    Platform.OS === "web"
      ? ({
          boxShadow: "0px 8px 16px rgba(255,255,255,0.12)",
          elevation: 5,
        } as const)
      : {
          shadowColor: "#ffffff",
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: 0.12,
          shadowRadius: 16,
          elevation: 5,
        },
};

/** Numeric elevation level for RN Paper Surface/Card (0–5, M3). Use for the elevation prop instead of raw numbers. */
export const elevationLevel = {
  level0: 0,
  level1: 1,
  level2: 2,
  level3: 3,
  level4: 4,
  level5: 5,
} as const;

// ======================================================
// COMPONENT STYLES (Material Design Components)
// ======================================================

/** Component style presets. Note: button/card colors are baked from static theme (light); for theme-aware UI use tokens/getMdTokens or Paper theme. */
export const components = {
  // Button styles (align with React Native Paper theme roundness = 8)
  button: {
    filled: {
      backgroundColor: theme.colors.primary,
      borderRadius: borderRadius.sm,
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.lg,
      ...elevation.level0,
    } as ViewStyle,

    filledTonal: {
      backgroundColor: theme.colors.secondaryContainer,
      borderRadius: borderRadius.sm,
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.lg,
      ...elevation.level0,
    } as ViewStyle,

    outlined: {
      backgroundColor: "transparent",
      borderWidth: 1,
      borderColor: theme.colors.outline,
      borderRadius: borderRadius.sm,
      paddingVertical: spacing.md - 1,
      paddingHorizontal: spacing.lg - 1,
    } as ViewStyle,

    text: {
      backgroundColor: "transparent",
      borderRadius: borderRadius.sm,
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.lg,
    } as ViewStyle,

    elevated: {
      backgroundColor: theme.colors.surface,
      borderRadius: borderRadius.sm,
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.lg,
      ...elevation.level1,
    } as ViewStyle,
  },

  // Card styles (M3: md.comp.filled-card.container.color = surface-container-highest; use getCardBodyBackground(theme.colors) at runtime)
  card: {
    filled: {
      backgroundColor: theme.colors.surfaceContainerHighest,
      borderRadius: borderRadius.md,
      padding: spacing.md,
      ...elevation.level0,
    } as ViewStyle,

    elevated: {
      backgroundColor: theme.colors.surfaceContainerHighest,
      borderRadius: borderRadius.md,
      padding: spacing.md,
      ...elevation.level1,
    } as ViewStyle,

    outlined: {
      backgroundColor: theme.colors.surfaceContainerHighest,
      borderRadius: borderRadius.md,
      padding: spacing.md,
      borderWidth: 1,
      borderColor: theme.colors.outline,
    } as ViewStyle,
  },

  // Input styles
  input: {
    filled: {
      backgroundColor: theme.colors.surfaceContainerHighest,
      borderRadius: borderRadius.xs,
      borderTopLeftRadius: borderRadius.xs,
      borderTopRightRadius: borderRadius.xs,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.onSurfaceVariant,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.md,
      paddingBottom: spacing.sm,
    } as ViewStyle,

    outlined: {
      backgroundColor: "transparent",
      borderRadius: borderRadius.xs,
      borderWidth: 1,
      borderColor: theme.colors.outline,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
    } as ViewStyle,
  },

  // List item styles (Material Design 3 list specs)
  // Ref: https://m3.material.io/components/lists/specs
  listItem: {
    /** One-line list item: md.comp.list.list-item.one-line.container.height (56dp), 16dp horizontal padding. */
    default: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
      minHeight: 56,
      flexDirection: "row",
      alignItems: "center",
    } as ViewStyle,

    /** Two-line list item: 72dp min height per M3. */
    twoLines: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      minHeight: 72,
      flexDirection: "row",
      alignItems: "center",
    } as ViewStyle,

    /** Three-line list item: 88dp height (M3 spec); fixed height with overflow hidden. */
    threeLines: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      minHeight: 88,
      maxHeight: 88,
      flexDirection: "row",
      alignItems: "flex-start",
      overflow: "hidden",
    } as ViewStyle,

    /** Single-action row (settings, nav): md.comp.list.list-item.one-line.container.height (56dp), same as default. */
    settingsRow: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
      minHeight: 56,
      flexDirection: "row",
      alignItems: "center",
    } as ViewStyle,

    /** Removes vertical padding from container so item content controls height. */
    settingsRowContainer: {
      paddingVertical: spacing.none,
    } as ViewStyle,

    /** Content slot: 24dp right padding per M3 (trailing element right padding). */
    contentStyle: {
      paddingRight: spacing.lg,
    } as ViewStyle,
  },

  /**
   * M3 list container: segmented style; roundness = md.sys.shape.corner.extra-small (4dp).
   * Use as wrapper for List.Item or List.Accordion groups.
   */
  listContainerSegmented: {
    borderRadius: borderRadius.xs,
    overflow: "hidden",
  } as ViewStyle,

  /**
   * M3 list container: standard style (square corners, full-width block).
   * Ref: https://m3.material.io/components/lists/specs
   */
  listContainerStandard: {
    borderRadius: borderRadius.none,
    overflow: "hidden",
  } as ViewStyle,

  /** M3 accordion: transparent so parent listContainer provides surface. */
  listAccordion: {
    backgroundColor: "transparent",
  } as ViewStyle,

  /** M3 list section header (Subheader) padding. */
  listSubheader: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  } as ViewStyle,

  // Navigation bar (M3 bottom nav bar). Ref: m3.material.io/components/navigation-bar/specs
  navBar: {
    /** md.comp.nav-bar.container.height (64dp per M3 spec). */
    containerHeight: 64,
    /** md.comp.navigation-bar.icon-size (24dp). */
    iconSize: 24,
    /** md.comp.navigation-bar.active-indicator height (32dp). */
    activeIndicatorHeight: 32,
    /** md.comp.navigation-bar.active-indicator width (64dp). */
    activeIndicatorWidth: 64,
  },

  // Icon button (M3). Ref: material-web tokens md-comp-icon-button.
  iconButton: {
    /** md.comp.icon-button.icon-size (24dp). */
    iconSize: 24,
    /** md.comp.icon-button.state-layer width/height (40dp touch target). */
    stateLayerWidth: 40,
    stateLayerHeight: 40,
    /** md.comp.icon-button.disabled.icon-opacity (0.38). */
    disabledIconOpacity: 0.38,
  },

  // Dialog (M3). Ref: material-web tokens md-comp-dialog.
  dialog: {
    /** md.comp.dialog.container-shape (corner-extra-large = 28dp). */
    containerShape: borderRadius.xl,
    /** M3: 8dp spacing between dialog action buttons. */
    actionsContainer: { gap: spacing.sm } as ViewStyle,
  },

  // Badge (M3). Ref: material-web tokens md-comp-badge.
  badge: {
    /** md.comp.badge.size (6dp dot). */
    size: 6,
    /** md.comp.badge.large-size (16dp with label). */
    largeSize: 16,
    /** Large badge horizontal padding between text and container edge (4dp). */
    largeHorizontalPadding: spacing.xs,
    /**
     * Route floating-toolbar list badge anchor, tuned for Paper IconButton geometry.
     * Keeps slight top-right overflow while visually touching the button edge.
     */
    routeFloatingToolbarAnchor: {
      topOffset: 6,
      rightOffset: 4,
    },
  },

  // Divider
  divider: {
    /** md.comp.divider.thickness (1px). */
    thickness: 1,
    full: {
      height: 1,
      backgroundColor: theme.colors.outlineVariant,
    } as ViewStyle,

    inset: {
      height: 1,
      backgroundColor: theme.colors.outlineVariant,
      marginLeft: spacing.md,
    } as ViewStyle,

    middle: {
      height: 1,
      backgroundColor: theme.colors.outlineVariant,
      marginHorizontal: spacing.md,
    } as ViewStyle,
  },

  // FAB (Floating Action Button)
  fab: {
    default: {
      backgroundColor: theme.colors.primaryContainer,
      borderRadius: borderRadius.lg,
      width: 56,
      height: 56,
      justifyContent: "center",
      alignItems: "center",
      ...elevation.level3,
    } as ViewStyle,

    large: {
      backgroundColor: theme.colors.primaryContainer,
      borderRadius: borderRadius.xl,
      width: 96,
      height: 96,
      justifyContent: "center",
      alignItems: "center",
      ...elevation.level3,
    } as ViewStyle,

    small: {
      backgroundColor: theme.colors.primaryContainer,
      borderRadius: borderRadius.md,
      width: 40,
      height: 40,
      justifyContent: "center",
      alignItems: "center",
      ...elevation.level3,
    } as ViewStyle,
  },

  // Chips (M3: assist, filter, input, suggestion). Ref: md-comp-*-chip.
  // md.comp.assist-chip.container.shape = md.sys.shape.corner.small (8dp) per M3 spec, not full pill.
  // md.comp.filter-chip.flat.selected.outline.width = 0 (no border when selected); unselected = 1.
  chip: {
    containerHeight: 32,
    containerShape: borderRadius.sm,
    outlineWidth: 1,
    selectedOutlineWidth: 0,
    leadingSpace: spacing.md,
    trailingSpace: spacing.md,
    iconLabelSpace: spacing.sm,
    iconSize: 18,
  },

  // Checkbox (M3). Ref: md-comp-checkbox.
  checkbox: {
    stateLayerSize: 40,
    iconSize: 18,
    containerShape: borderRadius.xs,
  },

  // Circular progress (M3). Ref: md-comp-circular-progress.
  circularProgress: {
    size: 48,
    trackWidth: 4,
    activeIndicatorWidth: 4,
  },

  // Linear progress (M3). Ref: md-comp-linear-progress.
  linearProgress: {
    trackHeight: 4,
    trackShape: borderRadius.full,
  },

  // Focus ring (M3). Ref: md-comp-focus-ring.
  focusRing: {
    width: 3,
    activeWidth: 8,
    outwardOffset: 2,
    inwardOffset: 0,
    duration: 600,
  },

  // Filled / outlined field container (M3). Ref: md-comp-filled-field, md-comp-outlined-field.
  filledField: {
    containerShape: borderRadius.xs,
    topSpace: 16,
    bottomSpace: 8,
    leadingSpace: spacing.md,
    trailingSpace: spacing.md,
  },
  outlinedField: {
    containerShape: borderRadius.xs,
    topSpace: 16,
    bottomSpace: 16,
    leadingSpace: spacing.md,
    trailingSpace: spacing.md,
  },

  // Filled / outlined / tonal icon button (M3). Same touch target as icon-button; variant-specific shape/color at runtime.
  filledIconButton: {
    stateLayerSize: 40,
    iconSize: 24,
    containerShape: borderRadius.full,
  },
  outlinedIconButton: {
    stateLayerSize: 40,
    iconSize: 24,
    containerShape: borderRadius.full,
    outlineWidth: 1,
  },
  filledTonalIconButton: {
    stateLayerSize: 40,
    iconSize: 24,
    containerShape: borderRadius.full,
  },

  // Menu (M3). Ref: md-comp-menu, md-comp-menu-item.
  menu: {
    containerShape: borderRadius.sm,
    minWidth: 112,
  },
  menuItem: {
    minHeight: 48,
    leadingSpace: spacing.md,
    trailingSpace: spacing.md,
  },

  // Navigation drawer (M3). Ref: md-comp-navigation-drawer.
  navigationDrawer: {
    containerWidth: 360,
    scrimOpacity: 0.32,
  },

  // Primary / secondary tabs (M3). Ref: md-comp-primary-tab, md-comp-secondary-tab.
  primaryTab: {
    containerHeight: 48,
    iconSize: 24,
    indicatorHeight: 3,
  },
  secondaryTab: {
    containerHeight: 48,
    iconSize: 24,
  },

  // Radio (M3). Ref: md-comp-radio.
  radio: {
    stateLayerSize: 40,
    iconSize: 20,
  },

  // Ripple (M3). Ref: md-comp-ripple — opacity/color from md-sys-state and md-sys-color at runtime.
  ripple: {
    // Opacity values come from theme opacity; no layout constants.
  },

  // Slider (M3). Ref: md-comp-slider.
  slider: {
    trackHeight: 4,
    trackShape: borderRadius.full,
    handleWidth: 20,
    handleHeight: 20,
    stateLayerSize: 48,
  },

  // Switch (M3). Ref: md-comp-switch.
  switch: {
    trackWidth: 52,
    trackHeight: 32,
    handleWidth: 16,
    handleHeight: 16,
    touchTargetSize: 48,
  },

  // Full-screen dialog (M3). Ref: md-comp-full-screen-dialog.
  fullScreenDialog: {
    containerShape: 0, // full-bleed; no corner radius on container
  },

  // FAB branded variant (M3). Ref: md-comp-fab-branded.
  fabBranded: {
    smallContainerShape: borderRadius.lg,
    largeContainerShape: borderRadius.xl,
  },

  // Generic item (M3 base for list-item, menu-item). Ref: md-comp-item.
  item: {
    minHeight: 48,
    leadingSpace: spacing.md,
    trailingSpace: spacing.md,
  },

  // Outlined segmented button (M3). Ref: md-comp-outlined-segmented-button.
  outlinedSegmentedButton: {
    containerShape: borderRadius.sm,
    segmentGap: 1,
  },
};

// ======================================================
// ANIMATION DURATIONS (Material Design 3 Motion)
// ======================================================
// Aligns with M3 motion duration tokens (short1–extraLong4).
// Ref: https://m3.material.io/styles/motion/easing-and-duration/tokens-specs

export const duration = {
  short1: 50,
  short2: 100,
  short3: 150,
  short4: 200,
  medium1: 250,
  medium2: 300,
  medium3: 350,
  medium4: 400,
  long1: 450,
  long2: 500,
  long3: 550,
  long4: 600,
  extraLong1: 700,
  extraLong2: 800,
  extraLong3: 900,
  extraLong4: 1000,
};

// ======================================================
// SPOTLIGHT (onboarding & progressive discovery hints)
// ======================================================
/** Tokens for SpotlightOverlay: dim, hole, glow, tooltip placement. */
export const spotlight = {
  overlayOpacity: 0.6,
  overlayOpacityHint: 0.3,
  holePadding: borderRadius.md,
  holePaddingHint: spacing.xs,
  maxHoleRadius: 180,
  /** "Add more stops" map step: hole sized to focus on the itinerary (slightly larger than default cap). */
  maxHoleRadiusMapStep: 220,
  /** Corner radius for rectangular spotlight hole (e.g. search bar step). */
  rectHoleCornerRadius: borderRadius.sm,
  glowStrokeOpacity: 0.35,
  glowOuterOpacity: 0.15,
  glowStrokeOpacityHint: 0.2,
  glowOuterOpacityHint: 0.1,
  tooltipHorizontalPadding: spacing.md,
  tooltipTouchGap: spacing.sm,
  tooltipSafePadding: borderRadius.md,
  tooltipEstimatedHeight: 220,
  /** Room below scrollable tooltip copy for primary button + vertical padding (max card height math). */
  tooltipFooterReserve: spacing.xxxl * 2 + spacing.lg,
  tooltipMinWidth: 280,
  /** Body text opacity in tooltip card (slightly muted for hierarchy). */
  tooltipBodyOpacity: 0.9,
  /** Fade-in/fade-out for onboarding (intro modal, location modal, SpotlightOverlay). Same value so each step has consistent timing. */
  enterDuration: duration.short4,
  exitDuration: duration.short4,
} as const;

// ======================================================
// ONBOARDING MOTION (semantic aliases for onboarding flow)
// ======================================================
/** Semantic motion tokens for onboarding and hints. Use these instead of raw timeout/translate literals. */
export const onboardingMotion = {
  /** Intro/location modal enter/exit durations (kept aligned with spotlight tokens). */
  modalEnterDuration: spotlight.enterDuration,
  modalExitDuration: spotlight.exitDuration,
  /** Intro/location content translate offsets for fade+slide choreography. */
  modalEnterTranslateY: spacing.md,
  modalExitTranslateY: -spacing.lg,
  /** Vertical space reserved for intro/location modal buttons so copy scrolls above (large text / small screens). */
  modalFooterReserve: spacing.xxxl * 4 + spacing.md,
  /** Tooltip rise distance when spotlight/hint appears. */
  tooltipEnterTranslateY: spacing.sm,
  /** Easing keys for onboarding enter/exit transitions (resolved via getMotionEasing). */
  enterEasing: "emphasizedDecelerate",
  exitEasing: "emphasizedAccelerate",
  /** Slightly soften overlay before advancing to the next step so retargeting feels less jumpy. */
  stepOverlaySoftenOpacity: 0.85,
  stepOverlaySoftenDuration: duration.short2,
  /** Wait after interactions/layout settle before showing first map spotlight hole. */
  stepSettleDelay: duration.medium3,
  /** Map onboarding settle delays for region transitions and fit-to-route. */
  mapSettleShortDelay: duration.short2,
  mapSettleMediumDelay: duration.short3,
  /** Cross-screen onboarding handoff delay (Navigate -> Compass) after route replace. */
  crossScreenHandoffDelay: duration.long2,
  /** Delay after closing search modal before showing follow-up sheet/action. */
  modalFollowupDelay: duration.long2,
  /** Hint delays: route toolbar hints and list hints. */
  routeHintDelay: duration.extraLong2,
  listHintDelay: duration.extraLong2,
  compassHintDelay: duration.extraLong1,
  compassHintSequenceDelay: duration.extraLong2,
  /** Initial map zoom-to-user delay when onboarding is not active. */
  initialMapZoomDelay: duration.long4,
  /** Bottom sheet present delay after interactions (native/web alignment). */
  sheetPresentDelay: duration.medium1,
} as const;

/**
 * Hot-path onboarding/settle timeouts used after layout, map camera, modal dismiss, and Navigate→Compass.
 * Android uses slightly shorter values so the flow feels snappier without dropping the navigate-search
 * settle guard (still ≥ one frame via runAfterInteractions + delay).
 */
export function getOnboardingTimingDelays(): {
  stepSettleDelay: number;
  mapSettleShortDelay: number;
  mapSettleMediumDelay: number;
  crossScreenHandoffDelay: number;
  modalFollowupDelay: number;
  sheetPresentDelay: number;
} {
  if (Platform.OS === "android") {
    return {
      stepSettleDelay: duration.medium2,
      mapSettleShortDelay: duration.short1,
      mapSettleMediumDelay: duration.short2,
      crossScreenHandoffDelay: duration.medium3,
      modalFollowupDelay: duration.medium4,
      sheetPresentDelay: duration.short4,
    };
  }
  return {
    stepSettleDelay: onboardingMotion.stepSettleDelay,
    mapSettleShortDelay: onboardingMotion.mapSettleShortDelay,
    mapSettleMediumDelay: onboardingMotion.mapSettleMediumDelay,
    crossScreenHandoffDelay: onboardingMotion.crossScreenHandoffDelay,
    modalFollowupDelay: onboardingMotion.modalFollowupDelay,
    sheetPresentDelay: onboardingMotion.sheetPresentDelay,
  };
}

/** Animated.timing duration when reduce motion is enabled (near-instant; keeps .start() callback ordering). */
export const reducedMotionEnterExitMs = 1;

// ======================================================
// MOTION EASING (Material Design 3)
// ======================================================
// Cubic-bezier [x1, y1, x2, y2] for use with Easing.bezier(...).
// Ref: https://m3.material.io/styles/motion/easing-and-duration/tokens-specs

export type MotionEasingKey =
  | "emphasized"
  | "emphasizedDecelerate"
  | "emphasizedAccelerate"
  | "standardDecelerate"
  | "standardAccelerate";

/** M3 motion easing curves (cubic-bezier control points). */
export const easing = {
  /** Default emphasized curve (decelerate); use for most enter/expand motion. */
  emphasized: [0.05, 0.7, 0.1, 1] as const,
  /** Emphasized decelerate: elements slowing at end of motion. */
  emphasizedDecelerate: [0.05, 0.7, 0.1, 1] as const,
  /** Emphasized accelerate: elements speeding at start (e.g. exit). */
  emphasizedAccelerate: [0.3, 0, 0.8, 0.15] as const,
  /** Standard decelerate: simple transitions. */
  standardDecelerate: [0, 0, 0, 1] as const,
  /** Standard accelerate: simple exits. */
  standardAccelerate: [0.3, 0, 1, 1] as const,
};

/**
 * Returns a React Native Easing function for the given M3 motion easing token.
 * Use with Animated.timing(..., { easing: getMotionEasing('emphasizedDecelerate') }).
 */
export function getMotionEasing(key: MotionEasingKey): (t: number) => number {
  const [x1, y1, x2, y2] = easing[key];
  return Easing.bezier(x1, y1, x2, y2);
}

// ======================================================
// ICON SIZES (M3-aligned; use these tokens app-wide)
// ======================================================
// Standardized to five sizes so all icons use tokens. Default for most UI is md (24).
// Ref: Material Web --md-icon-size 24px; icon button uses same scale.

export const iconSize = {
  xs: 16,
  sm: 20,
  md: 24,
  lg: 32,
  xl: 48,
};

// ======================================================
// CONTAINER WIDTHS (Responsive)
// ======================================================

export const containerWidth = {
  xs: 360, // Mobile
  sm: 600, // Tablet portrait
  md: 905, // Tablet landscape
  lg: 1240, // Desktop
  xl: 1440, // Large desktop
};

// ======================================================
// M3 WINDOW SIZE CLASSES (Material Design layout)
// ======================================================
/**
 * M3 window size class breakpoints (dp). Used to classify available window size
 * for adaptive layout (e.g. single vs two-pane). Width and height are classified
 * separately. Aligns with Android Window Size Classes and M3 layout guidance.
 * @see https://m3.material.io/foundations/adaptive-design/overview
 * @see https://developer.android.com/develop/ui/views/layout/use-window-size-classes
 */
export const windowSizeClassBreakpoints = {
  /** Width (dp): compact < 600; medium 600–840; expanded 840–1200; large 1200–1600; extraLarge ≥ 1600. */
  width: {
    medium: 600,
    expanded: 840,
    large: 1200,
    extraLarge: 1600,
  },
  /** Height (dp): compact < 480; medium 480–900; expanded ≥ 900. */
  height: {
    medium: 480,
    expanded: 900,
  },
} as const;

/** M3 width window size class (compact = phone portrait; expanded+ = tablet/desktop). */
export type WindowWidthSizeClass =
  | "compact"
  | "medium"
  | "expanded"
  | "large"
  | "extraLarge";

/** M3 height window size class (compact = e.g. phone landscape; expanded = tablet portrait). */
export type WindowHeightSizeClass = "compact" | "medium" | "expanded";

export interface WindowSizeClass {
  width: WindowWidthSizeClass;
  height: WindowHeightSizeClass;
}

/**
 * Compute M3 window size class from window dimensions in dp (or logical px).
 * Use with useWindowDimensions(): on native, dimensions are already dp; on web, use as-is for consistency.
 */
export function computeWindowSizeClass(
  widthDp: number,
  heightDp: number,
): WindowSizeClass {
  const w = windowSizeClassBreakpoints.width;
  const width: WindowWidthSizeClass =
    widthDp >= w.extraLarge
      ? "extraLarge"
      : widthDp >= w.large
        ? "large"
        : widthDp >= w.expanded
          ? "expanded"
          : widthDp >= w.medium
            ? "medium"
            : "compact";

  const h = windowSizeClassBreakpoints.height;
  const height: WindowHeightSizeClass =
    heightDp >= h.expanded
      ? "expanded"
      : heightDp >= h.medium
        ? "medium"
        : "compact";

  return { width, height };
}

/** Order of M3 width size classes for "at least" comparisons (compact < medium < expanded < large < extraLarge). */
const WIDTH_CLASS_ORDER: WindowWidthSizeClass[] = [
  "compact",
  "medium",
  "expanded",
  "large",
  "extraLarge",
];

/**
 * True when the current width class is at least the given minimum (e.g. isWidthAtLeast(w, 'expanded') for tablet+).
 * Use with useWindowSizeClass().width for responsive layout decisions.
 */
export function isWidthAtLeast(
  widthClass: WindowWidthSizeClass,
  min: WindowWidthSizeClass,
): boolean {
  return (
    WIDTH_CLASS_ORDER.indexOf(widthClass) >= WIDTH_CLASS_ORDER.indexOf(min)
  );
}

// ======================================================
// HELPER FUNCTIONS
// ======================================================

/**
 * Get responsive spacing based on screen width
 */
export function getResponsiveSpacing(screenWidth: number): number {
  if (screenWidth < containerWidth.sm) return spacing.sm;
  if (screenWidth < containerWidth.md) return spacing.md;
  return spacing.lg;
}

/**
 * Card body background color (M3: md.comp.filled-card.container.color = surface-container-highest).
 * Use this for all card backgrounds so cards contrast with the page (surface/background).
 * Pass theme.colors from useTheme(); supports both light and dark.
 */
export function getCardBodyBackground(colors: {
  surfaceContainerHighest?: string;
  surface?: string;
  background?: string;
}): string {
  // Fallback is light-only; callers must pass full theme.colors (e.g. from useTheme()) for dark mode.
  return (
    colors.surfaceContainerHighest ??
    colors.surface ??
    colors.background ??
    "#fff"
  );
}

/**
 * Create a surface style with optional elevation
 */
export function createSurface(
  elevationLevel: keyof typeof elevation = "level1",
): ViewStyle {
  return {
    backgroundColor: theme.colors.surface,
    borderRadius: borderRadius.md,
    ...elevation[elevationLevel],
  };
}

/**
 * Create a premium card style
 */
export function createPremiumCard(
  variant: "elevated" | "outlined" | "filled" = "elevated",
): ViewStyle {
  return {
    ...components.card[variant],
    padding: spacing.lg,
  };
}

/**
 * Create a surface style that uses elevation colors instead of shadows.
 */
export function createElevationSurfaceStyle(
  colors: { elevation: Record<string, string> },
  level: keyof typeof theme.colors.elevation = "level2",
): ViewStyle {
  if (Platform.OS === "web") {
    return {
      backgroundColor: colors.elevation[level] ?? theme.colors.elevation.level2,
      boxShadow: "none",
      elevation: 0,
    } as WebShadowStyle;
  }

  return {
    backgroundColor: colors.elevation[level] ?? theme.colors.elevation.level2,
    shadowColor: "transparent",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  };
}

export default {
  typography,
  spacing,
  borderRadius,
  elevation,
  components,
  duration,
  easing,
  getMotionEasing,
  iconSize,
  containerWidth,
  spotlight,
  onboardingMotion,
  windowSizeClassBreakpoints,
  computeWindowSizeClass,
  isWidthAtLeast,
  getResponsiveSpacing,
  getCardBodyBackground,
  createSurface,
  createPremiumCard,
  createElevationSurfaceStyle,
};
