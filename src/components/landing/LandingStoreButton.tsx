/**
 * Shared App Store / Google Play button for the landing page.
 * Single style: "Download on" / "App Store" (or Google Play), with M3 hover state layer on web.
 */
import { MaterialCommunityIcons } from "@expo/vector-icons";
import React, { useState } from "react";
import type { TextStyle, ViewStyle } from "react-native";
import {
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  borderRadius,
  iconSize,
  layout,
  spacing,
  typography,
} from "../../constants/design";
import { opacity, withOpacity } from "../../constants/theme";

export type StoreKind = "apple" | "google";

const STORE_CONFIG: Record<
  StoreKind,
  { icon: "apple" | "google-play"; accessibilityLabel: string }
> = {
  apple: { icon: "apple", accessibilityLabel: "Download on the App Store" },
  google: { icon: "google-play", accessibilityLabel: "Get it on Google Play" },
};

/** "Download on" / "App Store" and "Download on" / "Google Play". */
const LABELS: Record<StoreKind, { small: string; large: string }> = {
  apple: { small: "Download on", large: "App Store" },
  google: { small: "Download on", large: "Google Play" },
};

export interface LandingStoreButtonProps {
  store: StoreKind;
  /** Ignored when `disabled` (no navigation). */
  url: string;
  /** When true, button grows to fill space in a row (e.g. hero); when false, width fits content. */
  fillWidth?: boolean;
  /**
   * When `fillWidth` is true: `flex` (default) shares space in a horizontal row; `stretch` fills the
   * parent width — use inside a column sibling of another `flex` button (e.g. hero + “Coming soon”).
   */
  fillWidthVariant?: "flex" | "stretch";
  /** Background color (e.g. themeColors.onBackground or themeColors.onSurface). */
  backgroundColor: string;
  /** Text/icon color (e.g. themeColors.surface). */
  iconAndTextColor: string;
  /** Non-interactive state (e.g. Play Store not live yet): M3 disabled opacity, no open URL. */
  disabled?: boolean;
  /** Shown as accessibility hint when disabled (e.g. translated “Coming soon”). */
  accessibilityHint?: string;
}

export function LandingStoreButton({
  store,
  url,
  fillWidth = false,
  fillWidthVariant = "flex",
  backgroundColor,
  iconAndTextColor,
  disabled = false,
  accessibilityHint,
}: LandingStoreButtonProps) {
  const config = STORE_CONFIG[store];
  const labels = LABELS[store];
  const isWeb = Platform.OS === "web";
  const [hovered, setHovered] = useState(false);

  const showHoverLayer = isWeb && hovered && !disabled;

  return (
    <Pressable
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        fillWidth &&
          (fillWidthVariant === "stretch"
            ? styles.buttonFillWidthStretch
            : styles.buttonFillWidth),
        // Web-only: RN ViewStyle typing omits `cursor`; match `Link` pattern.
        isWeb &&
          disabled &&
          ({ cursor: "not-allowed" } as object),
        {
          backgroundColor,
          opacity: disabled
            ? opacity.disabled
            : pressed
              ? 0.9
              : 1,
        },
      ]}
      onPress={() => {
        if (!disabled) Linking.openURL(url);
      }}
      accessibilityRole="link"
      accessibilityLabel={config.accessibilityLabel}
      accessibilityState={{ disabled }}
      {...(accessibilityHint != null && accessibilityHint !== ""
        ? { accessibilityHint }
        : {})}
      {...(isWeb &&
        !disabled && {
          onMouseEnter: () => setHovered(true),
          onMouseLeave: () => setHovered(false),
        })}
    >
      {/* Web-only hover: M3 state layer — light overlay on whole button so dark bg appears lighter. */}
      {showHoverLayer && (
        <View
          style={[
            styles.hoverOverlay,
            {
              backgroundColor: withOpacity(iconAndTextColor, opacity.hover),
              pointerEvents: "none",
            },
          ]}
        />
      )}
      <MaterialCommunityIcons
        name={config.icon}
        size={iconSize.xl}
        color={iconAndTextColor}
      />
      <View style={styles.labels}>
        <Text style={[styles.labelSmall, { color: iconAndTextColor }]}>
          {labels.small}
        </Text>
        <Text style={[styles.labelLarge, { color: iconAndTextColor }]}>
          {labels.large}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: borderRadius.md,
    minWidth: layout.minButtonWidth,
    position: "relative",
  } as ViewStyle,
  /** Applied when fillWidth: button shares row space (e.g. hero CTAs). */
  buttonFillWidth: {
    flex: 1,
  } as ViewStyle,
  /** When fillWidth inside a column: full width without flex-grow on the cross axis. */
  buttonFillWidthStretch: {
    alignSelf: "stretch",
    width: "100%",
  } as ViewStyle,
  /** Full-bleed overlay for hover state; backgroundColor set inline from theme (M3 state layer). */
  hoverOverlay: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: borderRadius.md,
  } as ViewStyle,
  labels: {
    marginLeft: spacing.sm,
  } as ViewStyle,
  labelSmall: {
    ...typography.labelSmall,
  } as TextStyle,
  labelLarge: {
    ...typography.titleMedium,
  } as TextStyle,
});
