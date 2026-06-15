/**
 * StaticSplashScreen
 *
 * Non-animated splash (logo + background only). Kept for reduced-motion or fallback
 * if AnimatedSplashScreen on web causes performance issues. Same visual as AnimatedSplashScreen.
 *
 * @see AnimatedSplashScreen.tsx (used on web and native: spin-to-North animation)
 */

import React from "react";
import { Image, ImageSourcePropType, StyleSheet, View } from "react-native";

export interface StaticSplashScreenProps {
  logoSource: ImageSourcePropType;
  backgroundColor: string;
  /** Accessibility label for the logo (default "Wandr"). */
  accessibilityLabel?: string;
}

/** Splash logo size — must match AnimatedSplashScreen for consistent branding. */
const LOGO_SIZE = 220;

export function StaticSplashScreen({
  logoSource,
  backgroundColor,
  accessibilityLabel = "Wandr",
}: StaticSplashScreenProps) {
  return (
    <View style={[styles.container, { backgroundColor }]}>
      <View style={styles.logoWrap}>
        <Image
          source={logoSource}
          style={styles.logo}
          resizeMode="contain"
          accessibilityLabel={accessibilityLabel}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  logoWrap: {
    width: LOGO_SIZE,
    height: LOGO_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  logo: {
    width: LOGO_SIZE,
    height: LOGO_SIZE,
  },
});
