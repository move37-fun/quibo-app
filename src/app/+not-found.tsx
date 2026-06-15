/**
 * 404 / Not Found route. Renders when no route matches (e.g. unknown path on web).
 * On web: uses LandingLayout (navbar + footer) for consistency with the rest of the site.
 * On native: full-screen centered content with link back to home.
 */
import { NotFoundContent } from "../components/landing/NotFoundContent";
import { LandingLayout } from "../components/landing/LandingLayout";
import React from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useTheme } from "../contexts/ThemeContext";

export default function NotFoundScreen() {
  const { themeColors } = useTheme();

  if (Platform.OS === "web") {
    return (
      <LandingLayout>
        <NotFoundContent />
      </LandingLayout>
    );
  }

  // Native: full-screen with theme background (no navbar/tabs for unmatched route).
  return (
    <View style={[styles.nativeContainer, { backgroundColor: themeColors.background }]}>
      <NotFoundContent />
    </View>
  );
}

const styles = StyleSheet.create({
  nativeContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
});
