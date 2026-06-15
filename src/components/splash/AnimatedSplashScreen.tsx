/**
 * AnimatedSplashScreen
 *
 * In-app splash shown while fonts load (web and native). Logo spins once and eases to rest
 * pointing North (top of screen). On native, animation runs on the UI thread via Reanimated;
 * on web it runs in JS. Same spin-to-North animation on both platforms.
 */

import React, { useEffect } from "react";
import { Image, ImageSourcePropType, StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

// ---------------------------------------------------------------------------
// Timing — match compass intro: multiple full spins then ease to North (emphasizedDecelerate).
// ---------------------------------------------------------------------------
const SPIN_DURATION_MS = 1400;

/** Logo spins 3 full turns then eases to North (like compass arrow intro: 720°+ in ~1s). */
const ROTATION_START_DEG = -1080;

/** M3 emphasized decelerate: slow ease-in to North. */
const easeOut = Easing.bezier(0.05, 0.7, 0.1, 1);

export interface AnimatedSplashScreenProps {
  logoSource: ImageSourcePropType;
  backgroundColor: string;
  /** Accessibility label for the logo (default "Wandr"). Optional so splash can render before LanguageProvider. */
  accessibilityLabel?: string;
}

export function AnimatedSplashScreen({
  logoSource,
  backgroundColor,
  accessibilityLabel = "Wandr",
}: AnimatedSplashScreenProps) {
  const rotation = useSharedValue(ROTATION_START_DEG);

  useEffect(() => {
    rotation.value = withTiming(0, {
      duration: SPIN_DURATION_MS,
      easing: easeOut,
    });
  }, [rotation]);

  const logoAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  return (
    <View style={[styles.container, { backgroundColor }]}>
      <Animated.View style={[styles.logoWrap, logoAnimatedStyle]}>
        <Image
          source={logoSource}
          style={styles.logo}
          resizeMode="contain"
          accessibilityLabel={accessibilityLabel}
        />
      </Animated.View>
    </View>
  );
}

/** Splash logo size — large enough to dominate the screen. No design token; kept local. */
const LOGO_SIZE = 220;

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
