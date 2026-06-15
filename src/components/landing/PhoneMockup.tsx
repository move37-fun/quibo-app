/**
 * Reusable phone mockup for the landing page (hero, feature CTA, get-app sections).
 * Frame with decorative notches and an inner screen area; dimensions from design constants.
 */
import React from "react";
import type { ViewStyle } from "react-native";
import { StyleSheet, View } from "react-native";
import {
  borderRadius,
  elevation,
  iconSize,
  layout,
} from "../../constants/design";
import { useTheme } from "../../contexts/ThemeContext";
import { useTranslation } from "../../hooks/useTranslation";

/** Large mockup (hero + get-app): 280×560, 14px border, 40px radius. */
const LARGE = {
  frameWidth: 280,
  frameHeight: 560,
  border: 14,
  radius: 40,
  notchWidth: 3,
  notchLeftOffset: -17,
  notchLeft1Top: 72,
  notchLeft1Height: iconSize.lg,
  notchLeft2Top: 124,
  notchLeft2Height: 46,
  notchLeft3Top: 178,
  notchLeft3Height: 46,
  notchRightTop: 142,
  notchRightHeight: 64,
  placeholderMinHeight: 200,
} as const;

/** Small mockup (feature CTA): 200×400, 10px border, 28px radius. */
const SMALL = {
  frameWidth: 200,
  frameHeight: 400,
  border: 10,
  radius: 28,
  notchWidth: 2,
  notchLeftOffset: -12,
  notchLeft1Top: 52,
  notchLeft1Height: iconSize.md,
  notchLeft2Top: 88,
  notchLeft2Height: 32,
  notchLeft3Top: 126,
  notchLeft3Height: 32,
  notchRightTop: 100,
  notchRightHeight: 44,
  placeholderMinHeight: layout.textAreaMinHeight,
} as const;

export type PhoneMockupSize = "large" | "small";

export interface PhoneMockupProps {
  /** Large (hero/get-app) or small (feature CTA). */
  size: PhoneMockupSize;
  /** Frame and notch color (e.g. themeColors.onBackground). */
  frameColor: string;
  /** Inner screen background (e.g. themeColors.surface). */
  screenBackgroundColor: string;
  /** Background of the content area inside the screen (e.g. themeColors.surfaceContainerLow). */
  placeholderBackgroundColor: string;
  /** Content inside the screen (e.g. icon or custom). */
  children: React.ReactNode;
  /** When true, apply drop shadow to the frame (e.g. feature CTA / get-app; not hero). */
  showShadow?: boolean;
}

export function PhoneMockup({
  size,
  frameColor,
  screenBackgroundColor,
  placeholderBackgroundColor,
  children,
  showShadow = false,
}: PhoneMockupProps) {
  const { isDark } = useTheme();
  const { translations } = useTranslation();
  const d = size === "large" ? LARGE : SMALL;
  const screenWidth = d.frameWidth - d.border * 2;
  const screenHeight = d.frameHeight - d.border * 2;
  // Match frame’s inner edge so the screen follows the bezel curve (avoids cramped status bar).
  const screenRadius = d.radius - d.border;

  /** Shadow: light mode = black (elevation.level5); dark mode = subtle light so it’s visible on dark backgrounds. */
  /** Shadow: light mode = elevation.level5; dark mode = darkModeLevel5 (platform-aware: boxShadow on web, shadow* on native). */
  const shadowStyle: ViewStyle | undefined = showShadow
    ? isDark
      ? elevation.darkModeLevel5
      : elevation.level5
    : undefined;

  const frameStyle: ViewStyle = {
    width: d.frameWidth,
    height: d.frameHeight,
    borderRadius: d.radius,
    borderWidth: d.border,
    backgroundColor: frameColor,
    borderColor: frameColor,
    ...shadowStyle,
  };

  /** Decorative notch (left = Dynamic Island–style cutouts, right = single pill). */
  const notchStyle = (
    top: number,
    height: number,
    left: boolean,
  ): ViewStyle => ({
    position: "absolute",
    ...(left ? { left: d.notchLeftOffset } : { right: -d.notchLeftOffset }),
    top,
    width: d.notchWidth,
    height,
    backgroundColor: frameColor,
    ...(left
      ? {
          borderTopLeftRadius: borderRadius.xs,
          borderBottomLeftRadius: borderRadius.xs,
        }
      : {
          borderTopRightRadius: borderRadius.xs,
          borderBottomRightRadius: borderRadius.xs,
        }),
  });

  return (
    <View
      style={styles.frame}
      accessibilityRole="image"
      accessibilityLabel={translations.common.phoneMockup}
    >
      <View style={frameStyle}>
        <View style={notchStyle(d.notchLeft1Top, d.notchLeft1Height, true)} />
        <View style={notchStyle(d.notchLeft2Top, d.notchLeft2Height, true)} />
        <View style={notchStyle(d.notchLeft3Top, d.notchLeft3Height, true)} />
        <View style={notchStyle(d.notchRightTop, d.notchRightHeight, false)} />
        <View
          style={[
            styles.screen,
            {
              width: screenWidth,
              height: screenHeight,
              borderRadius: screenRadius,
              backgroundColor: screenBackgroundColor,
            },
          ]}
        >
          {/* Absolute fill so screenshot/content goes edge-to-edge and is clipped by screen’s overflow. */}
          <View
            style={[
              StyleSheet.absoluteFillObject,
              styles.placeholder,
              {
                minHeight: d.placeholderMinHeight,
                backgroundColor: placeholderBackgroundColor,
              },
            ]}
          >
            {children}
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {},
  screen: {
    overflow: "hidden",
  } as ViewStyle,
  placeholder: {
    alignItems: "center",
    justifyContent: "center",
  } as ViewStyle,
});
