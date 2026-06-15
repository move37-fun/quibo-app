/**
 * Theme Constants
 *
 * Material Design 3 theme configuration with color system, typography, and styling.
 * Provides both light and dark theme variants with full Material Design 3 color palette.
 *
 * Color System:
 * - Primary: Vibrant Purple - Major actions, buttons, emphasis
 * - Secondary: Bright Yellow-Green - Accents, highlights, secondary actions
 * - Tertiary: Pink Magenta - Tertiary actions, special highlights
 * - Semantic colors: Success (green), Alert (amber), Error (red)
 * - Full light/dark mode support
 * - Surface, container, and outline variants for elevation
 *
 * Also includes:
 * - React Native Paper theme configuration
 * - Font configuration (Roboto; must match fonts loaded in app _layout)
 * - Opacity values for state layers
 * - Elevation shadows
 * - Helper functions for color manipulation
 *
 * Reference: Material Design 3 Guidelines - https://m3.material.io/
 *
 * For M3 token naming (md.sys.color, etc.), use the token layer:
 * import { getMdSysTokens, md } from "./tokens".
 */

import { Platform } from "react-native";
import type { MD3Theme } from "react-native-paper";
import {
    MD3DarkTheme,
    MD3LightTheme,
    configureFonts,
} from "react-native-paper";

/**
 * Paper theme colors extended with M3 surface container tokens used by our design system.
 * MD3Theme.colors does not include surfaceContainerLow/Highest; we add them for list items, cards, etc.
 */
export type PaperThemeColors = MD3Theme["colors"] & {
  surfaceContainerLow: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
};

/** Paper theme type with extended colors so theme.colors.surfaceContainerHighest is typed. */
export type PaperTheme = Omit<MD3Theme, "colors"> & { colors: PaperThemeColors };

export type ColorScheme = "light" | "dark";

export interface ThemeColors {
  // Core Brand Colors
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;

  secondary: string;
  onSecondary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;

  tertiary: string;
  onTertiary: string;
  tertiaryContainer: string;
  onTertiaryContainer: string;

  // Semantic Colors
  error: string;
  onError: string;
  errorContainer: string;
  onErrorContainer: string;

  success: string;
  onSuccess: string;
  successContainer: string;
  onSuccessContainer: string;

  alert: string;
  onAlert: string;
  alertContainer: string;
  onAlertContainer: string;

  // Surfaces & Backgrounds
  background: string;
  onBackground: string;

  surface: string;
  onSurface: string;
  surfaceVariant: string;
  onSurfaceVariant: string;

  surfaceDim: string;
  surfaceBright: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;

  // Outlines & Borders
  outline: string;
  outlineVariant: string;

  // Other
  shadow: string;
  scrim: string;
  inverseSurface: string;
  inverseOnSurface: string;
  inversePrimary: string;

  surfaceTint: string;

  /** M3 elevation surface tint colors (level0 = surface, level1–5 = primary blend). */
  elevation: {
    level0: string;
    level1: string;
    level2: string;
    level3: string;
    level4: string;
    level5: string;
  };
}

const lightColors: ThemeColors = {
  // Primary (Vibrant Purple)
  primary: "#4F46D2",
  onPrimary: "#FFFFFF",
  primaryContainer: "#6861ED",
  onPrimaryContainer: "#FFFBFF",

  // Secondary (Bright Yellow-Green)
  secondary: "#5C6306",
  onSecondary: "#FFFFFF",
  secondaryContainer: "#F6FF96",
  onSecondaryContainer: "#6F761D",

  // Tertiary (Pink Magenta)
  tertiary: "#9A2A93",
  onTertiary: "#FFFFFF",
  tertiaryContainer: "#B846AE",
  onTertiaryContainer: "#FFFBFF",

  // Error
  error: "#BA1A1A",
  onError: "#FFFFFF",
  errorContainer: "#FFDAD6",
  onErrorContainer: "#93000A",

  // Success (Extended Color)
  success: "#059669",
  onSuccess: "#FFFFFF",
  successContainer: "#A7F3D0",
  onSuccessContainer: "#064E3B",

  // Alert (Extended Color). Darkened so onAlert meets WCAG AA 4.5:1 (was #CA8A04, 2.94:1).
  alert: "#9A6B00",
  onAlert: "#FFFFFF",
  alertContainer: "#FDE68A",
  onAlertContainer: "#78350F",

  // Background
  background: "#FCF8FF",
  onBackground: "#1B1B23",

  // Surface
  surface: "#FCF8FF",
  onSurface: "#1B1B23",
  surfaceVariant: "#E4E0F3",
  onSurfaceVariant: "#464554",

  surfaceDim: "#DCD8E4",
  surfaceBright: "#FCF8FF",
  surfaceContainerLowest: "#FFFFFF",
  surfaceContainerLow: "#F6F2FE",
  surfaceContainer: "#F0ECF8",
  surfaceContainerHigh: "#EAE6F2",
  surfaceContainerHighest: "#E4E1ED",

  // Outlines
  outline: "#777586",
  outlineVariant: "#C7C4D7",

  // Other
  shadow: "#000000",
  scrim: "#000000",
  inverseSurface: "#302F38",
  inverseOnSurface: "#F3EFFB",
  inversePrimary: "#C3C0FF",

  surfaceTint: "#5148D5",

  // Elevation (surface tint: primary overlay on surface)
  elevation: {
    level0: "#FCF8FF",
    level1: blendColor("#FCF8FF", "#4F46D2", 0.05),
    level2: blendColor("#FCF8FF", "#4F46D2", 0.08),
    level3: blendColor("#FCF8FF", "#4F46D2", 0.11),
    level4: blendColor("#FCF8FF", "#4F46D2", 0.12),
    level5: blendColor("#FCF8FF", "#4F46D2", 0.14),
  },
};

const darkColors: ThemeColors = {
  // Primary (Light Purple)
  primary: "#C3C0FF",
  onPrimary: "#2000A4",
  primaryContainer: "#8781FF",
  onPrimaryContainer: "#0B0053",

  // Secondary (Bright Yellow-Green)
  secondary: "#FFFFFF",
  onSecondary: "#2F3300",
  secondaryContainer: "#E1EA83",
  onSecondaryContainer: "#62690F",

  // Tertiary (Light Pink Magenta)
  tertiary: "#FFABF0",
  onTertiary: "#5C0059",
  tertiaryContainer: "#D963CC",
  onTertiaryContainer: "#2B002A",

  // Error
  error: "#FFB4AB",
  onError: "#690005",
  errorContainer: "#93000A",
  onErrorContainer: "#FFDAD6",

  // Success
  success: "#6EE7B7",
  onSuccess: "#064E3B",
  successContainer: "#065F46",
  onSuccessContainer: "#D1FAE5",

  // Alert
  alert: "#FCD34D",
  onAlert: "#78350F",
  alertContainer: "#92400E",
  onAlertContainer: "#FEF3C7",

  // Background
  background: "#13131B",
  onBackground: "#E4E1ED",

  // Surface
  surface: "#13131B",
  onSurface: "#E4E1ED",
  surfaceVariant: "#464554",
  onSurfaceVariant: "#C7C4D7",

  surfaceDim: "#13131B",
  surfaceBright: "#393841",
  surfaceContainerLowest: "#0E0D15",
  surfaceContainerLow: "#1B1B23",
  surfaceContainer: "#1F1F27",
  surfaceContainerHigh: "#2A2932",
  surfaceContainerHighest: "#35343D",

  // Outlines
  outline: "#918FA0",
  outlineVariant: "#464554",

  // Other
  shadow: "#000000",
  scrim: "#000000",
  inverseSurface: "#E4E1ED",
  inverseOnSurface: "#302F38",
  inversePrimary: "#5148D5",

  surfaceTint: "#C3C0FF",

  // Elevation (surface tint: primary overlay on surface)
  elevation: {
    level0: "#13131B",
    level1: blendColor("#13131B", "#C3C0FF", 0.05),
    level2: blendColor("#13131B", "#C3C0FF", 0.08),
    level3: blendColor("#13131B", "#C3C0FF", 0.11),
    level4: blendColor("#13131B", "#C3C0FF", 0.12),
    level5: blendColor("#13131B", "#C3C0FF", 0.14),
  },
};

/**
 * Get theme colors based on color scheme
 */
export function getThemeColors(scheme: ColorScheme = "light"): ThemeColors {
  return scheme === "dark" ? darkColors : lightColors;
}

/**
 * Default theme (light mode)
 * Use this for most components
 */
export const theme = {
  colors: lightColors,
  colorScheme: "light" as ColorScheme,
};

/**
 * Dark theme
 */
export const darkTheme = {
  colors: darkColors,
  colorScheme: "dark" as ColorScheme,
};

/**
 * Common opacity values for Material Design.
 * pressed/activated etc. are for state layers; pressedElement/pressedElementStrong are for whole-element pressed feedback.
 */
export const opacity = {
  disabled: 0.38,
  hover: 0.08,
  focus: 0.12,
  selected: 0.12,
  activated: 0.12,
  pressed: 0.12,
  dragged: 0.16,
  /** Whole-element opacity when pressed (e.g. links, list items). */
  pressedElement: 0.7,
  /** Stronger whole-element pressed feedback (e.g. cards). */
  pressedElementStrong: 0.9,
};

/**
 * Helper function to add opacity to hex colors
 */
export function withOpacity(color: string, opacity: number): string {
  const alpha = Math.round(opacity * 255)
    .toString(16)
    .padStart(2, "0");
  return `${color}${alpha}`;
}

/**
 * Elevation shadows for Material Design
 */
export const elevation = {
  level0:
    Platform.OS === "web"
      ? ({ boxShadow: "none", elevation: 0 } as const)
      : {
          shadowColor: "#000000",
          shadowOffset: { width: 0, height: 0 },
          shadowOpacity: 0,
          shadowRadius: 0,
          elevation: 0,
        },
  level1:
    Platform.OS === "web"
      ? ({ boxShadow: "0px 1px 3px rgba(0,0,0,0.05)", elevation: 1 } as const)
      : {
          shadowColor: "#000000",
          shadowOffset: { width: 0, height: 1 },
          shadowOpacity: 0.05,
          shadowRadius: 3,
          elevation: 1,
        },
  level2:
    Platform.OS === "web"
      ? ({ boxShadow: "0px 1px 4px rgba(0,0,0,0.08)", elevation: 2 } as const)
      : {
          shadowColor: "#000000",
          shadowOffset: { width: 0, height: 1 },
          shadowOpacity: 0.08,
          shadowRadius: 4,
          elevation: 2,
        },
  level3:
    Platform.OS === "web"
      ? ({ boxShadow: "0px 4px 8px rgba(0,0,0,0.1)", elevation: 3 } as const)
      : {
          shadowColor: "#000000",
          shadowOffset: { width: 0, height: 4 },
          shadowOpacity: 0.1,
          shadowRadius: 8,
          elevation: 3,
        },
  level4:
    Platform.OS === "web"
      ? ({ boxShadow: "0px 6px 12px rgba(0,0,0,0.12)", elevation: 4 } as const)
      : {
          shadowColor: "#000000",
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: 0.12,
          shadowRadius: 12,
          elevation: 4,
        },
  level5:
    Platform.OS === "web"
      ? ({ boxShadow: "0px 8px 16px rgba(0,0,0,0.15)", elevation: 5 } as const)
      : {
          shadowColor: "#000000",
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: 0.15,
          shadowRadius: 16,
          elevation: 5,
        },
};

// ======================================================
// REACT NATIVE PAPER THEME CONFIGURATION
// ======================================================

/**
 * Helper function to add opacity to hex colors (used in Paper theme)
 */
function addOpacityToColor(color: string, opacity: number): string {
  const alpha = Math.round(opacity * 255)
    .toString(16)
    .padStart(2, "0");
  return `${color}${alpha}`;
}

/**
 * Blend two hex colors: result = base * (1 - t) + tint * t.
 * Used for elevation surface tint (primary overlay on surface).
 */
export function blendColor(base: string, tint: string, t: number): string {
  const parse = (hex: string) => {
    const n = hex.replace("#", "");
    return [
      parseInt(n.slice(0, 2), 16),
      parseInt(n.slice(2, 4), 16),
      parseInt(n.slice(4, 6), 16),
    ];
  };
  const [r1, g1, b1] = parse(base);
  const [r2, g2, b2] = parse(tint);
  const r = Math.round(r1 * (1 - t) + r2 * t);
  const g = Math.round(g1 * (1 - t) + g2 * t);
  const b = Math.round(b1 * (1 - t) + b2 * t);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

/**
 * Font configuration for React Native Paper. Uses Roboto to match the fonts
 * loaded in app _layout (useFonts). Paper components (Button, TextInput, etc.)
 * use these variants; they must reference loaded font names.
 */
const fontConfig = {
  fontFamily: "Roboto_400Regular",
  // Light variants
  displayLarge: {
    fontFamily: "Roboto_300Light",
    fontSize: 57,
    lineHeight: 64,
    fontWeight: "400" as const,
    letterSpacing: -0.25,
  },
  displayMedium: {
    fontFamily: "Roboto_300Light",
    fontSize: 45,
    lineHeight: 52,
    fontWeight: "400" as const,
    letterSpacing: 0,
  },
  displaySmall: {
    fontFamily: "Roboto_300Light",
    fontSize: 36,
    lineHeight: 44,
    fontWeight: "400" as const,
    letterSpacing: 0,
  },
  // Headlines
  headlineLarge: {
    fontFamily: "Roboto_400Regular",
    fontSize: 32,
    lineHeight: 40,
    fontWeight: "400" as const,
    letterSpacing: 0,
  },
  headlineMedium: {
    fontFamily: "Roboto_400Regular",
    fontSize: 28,
    lineHeight: 36,
    fontWeight: "400" as const,
    letterSpacing: 0,
  },
  headlineSmall: {
    fontFamily: "Roboto_400Regular",
    fontSize: 24,
    lineHeight: 32,
    fontWeight: "400" as const,
    letterSpacing: 0,
  },
  // Titles
  titleLarge: {
    fontFamily: "Roboto_400Regular",
    fontSize: 22,
    lineHeight: 28,
    fontWeight: "400" as const,
    letterSpacing: 0,
  },
  titleMedium: {
    fontFamily: "Roboto_500Medium",
    fontSize: 16,
    lineHeight: 24,
    fontWeight: "500" as const,
    letterSpacing: 0.15,
  },
  titleSmall: {
    fontFamily: "Roboto_500Medium",
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "500" as const,
    letterSpacing: 0.1,
  },
  // Labels (used by Button, Chip, etc.)
  labelLarge: {
    fontFamily: "Roboto_500Medium",
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "500" as const,
    letterSpacing: 0.1,
  },
  labelMedium: {
    fontFamily: "Roboto_500Medium",
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "500" as const,
    letterSpacing: 0.5,
  },
  labelSmall: {
    fontFamily: "Roboto_500Medium",
    fontSize: 11,
    lineHeight: 16,
    fontWeight: "500" as const,
    letterSpacing: 0.5,
  },
  // Body
  bodyLarge: {
    fontFamily: "Roboto_400Regular",
    fontSize: 16,
    lineHeight: 24,
    fontWeight: "400" as const,
    letterSpacing: 0.5,
  },
  bodyMedium: {
    fontFamily: "Roboto_400Regular",
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "400" as const,
    letterSpacing: 0.25,
  },
  bodySmall: {
    fontFamily: "Roboto_400Regular",
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "400" as const,
    letterSpacing: 0.4,
  },
  // Default
  default: {
    fontFamily: "Roboto_400Regular",
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "400" as const,
    letterSpacing: 0.25,
  },
};

/**
 * React Native Paper theme with Material Design 3 colors and Roboto font.
 * Uses PaperTheme so colors include surfaceContainerLow/Highest for our design tokens.
 */
export const paperTheme: PaperTheme = {
  ...MD3LightTheme,
  colors: {
    ...MD3LightTheme.colors,
    // Primary
    primary: lightColors.primary,
    onPrimary: lightColors.onPrimary,
    primaryContainer: lightColors.primaryContainer,
    onPrimaryContainer: lightColors.onPrimaryContainer,
    // Secondary
    secondary: lightColors.secondary,
    onSecondary: lightColors.onSecondary,
    secondaryContainer: lightColors.secondaryContainer,
    onSecondaryContainer: lightColors.onSecondaryContainer,
    // Tertiary
    tertiary: lightColors.tertiary,
    onTertiary: lightColors.onTertiary,
    tertiaryContainer: lightColors.tertiaryContainer,
    onTertiaryContainer: lightColors.onTertiaryContainer,
    // Error
    error: lightColors.error,
    onError: lightColors.onError,
    errorContainer: lightColors.errorContainer,
    onErrorContainer: lightColors.onErrorContainer,
    // Background
    background: lightColors.background,
    onBackground: lightColors.onBackground,
    // Surface
    surface: lightColors.surface,
    onSurface: lightColors.onSurface,
    surfaceVariant: lightColors.surfaceVariant,
    onSurfaceVariant: lightColors.onSurfaceVariant,
    surfaceContainerLow: lightColors.surfaceContainerLow,
    surfaceContainerHigh: lightColors.surfaceContainerHigh,
    surfaceContainerHighest: lightColors.surfaceContainerHighest,
    surfaceDisabled: addOpacityToColor(lightColors.onSurface, 0.12),
    onSurfaceDisabled: addOpacityToColor(lightColors.onSurface, 0.38),
    // Outline
    outline: lightColors.outline,
    outlineVariant: lightColors.outlineVariant,
    // Elevation (surface tint: primary overlay opacity)
    // level0 = transparent (surface), level1 = 5%, level2 = 8%, level3 = 11%, level4 = 12%, level5 = 14%
    elevation: {
      level0: lightColors.surface,
      level1: blendColor(lightColors.surface, lightColors.primary, 0.05),
      level2: blendColor(lightColors.surface, lightColors.primary, 0.08),
      level3: blendColor(lightColors.surface, lightColors.primary, 0.11),
      level4: blendColor(lightColors.surface, lightColors.primary, 0.12),
      level5: blendColor(lightColors.surface, lightColors.primary, 0.14),
    },
    // Other
    shadow: lightColors.shadow,
    scrim: lightColors.scrim,
    inverseSurface: lightColors.inverseSurface,
    inverseOnSurface: lightColors.inverseOnSurface,
    inversePrimary: lightColors.inversePrimary,
    backdrop: addOpacityToColor(lightColors.scrim, 0.4),
  } as PaperThemeColors,
  fonts: configureFonts({ config: fontConfig }),
  // Roundness for Paper components. MD3 "small" = 8dp. Chip uses roundness*2 by default (pill shape); we pass style={{ borderRadius: theme.roundness }} so chips are slightly rounded like buttons.
  roundness: 8,
};

/**
 * Dark theme for React Native Paper.
 * Uses PaperTheme so colors include surfaceContainerLow/Highest for our design tokens.
 */
export const paperDarkTheme: PaperTheme = {
  ...MD3DarkTheme,
  colors: {
    ...MD3DarkTheme.colors,
    // Primary
    primary: darkColors.primary,
    onPrimary: darkColors.onPrimary,
    primaryContainer: darkColors.primaryContainer,
    onPrimaryContainer: darkColors.onPrimaryContainer,
    // Secondary
    secondary: darkColors.secondary,
    onSecondary: darkColors.onSecondary,
    secondaryContainer: darkColors.secondaryContainer,
    onSecondaryContainer: darkColors.onSecondaryContainer,
    // Tertiary
    tertiary: darkColors.tertiary,
    onTertiary: darkColors.onTertiary,
    tertiaryContainer: darkColors.tertiaryContainer,
    onTertiaryContainer: darkColors.onTertiaryContainer,
    // Error
    error: darkColors.error,
    onError: darkColors.onError,
    errorContainer: darkColors.errorContainer,
    onErrorContainer: darkColors.onErrorContainer,
    // Background
    background: darkColors.background,
    onBackground: darkColors.onBackground,
    // Surface
    surface: darkColors.surface,
    onSurface: darkColors.onSurface,
    surfaceVariant: darkColors.surfaceVariant,
    onSurfaceVariant: darkColors.onSurfaceVariant,
    surfaceContainerLow: darkColors.surfaceContainerLow,
    surfaceContainerHigh: darkColors.surfaceContainerHigh,
    surfaceContainerHighest: darkColors.surfaceContainerHighest,
    surfaceDisabled: addOpacityToColor(darkColors.onSurface, 0.12),
    onSurfaceDisabled: addOpacityToColor(darkColors.onSurface, 0.38),
    // Outline
    outline: darkColors.outline,
    outlineVariant: darkColors.outlineVariant,
    // Elevation (surface tint: primary overlay opacity)
    // level0 = transparent (surface), level1 = 5%, level2 = 8%, level3 = 11%, level4 = 12%, level5 = 14%
    elevation: {
      level0: darkColors.surface,
      level1: blendColor(darkColors.surface, darkColors.primary, 0.05),
      level2: blendColor(darkColors.surface, darkColors.primary, 0.08),
      level3: blendColor(darkColors.surface, darkColors.primary, 0.11),
      level4: blendColor(darkColors.surface, darkColors.primary, 0.12),
      level5: blendColor(darkColors.surface, darkColors.primary, 0.14),
    },
    // Other
    shadow: darkColors.shadow,
    scrim: darkColors.scrim,
    inverseSurface: darkColors.inverseSurface,
    inverseOnSurface: darkColors.inverseOnSurface,
    inversePrimary: darkColors.inversePrimary,
    backdrop: addOpacityToColor(darkColors.scrim, 0.4),
  } as PaperThemeColors,
  fonts: configureFonts({ config: fontConfig }),
  // Match light theme roundness (MD3 "small" = 8dp) for consistent buttons/chips/inputs.
  roundness: 8,
};

export default theme;
