/**
 * Maintenance route. Shown when a page or section is under scheduled maintenance.
 * On web: (landing) layout provides LandingLayout. On native: full-screen centered content.
 * Redirect here (e.g. from middleware or a feature flag) when a page is temporarily disabled.
 */
import { MaintenanceContent } from "../../components/landing/MaintenanceContent";
import React from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useTheme } from "../../contexts/ThemeContext";

export default function MaintenanceScreen() {
  const { themeColors } = useTheme();

  if (Platform.OS === "web") {
    return <MaintenanceContent />;
  }

  // Native: full-screen with theme background (no navbar/tabs).
  return (
    <View
      style={[
        styles.nativeContainer,
        { backgroundColor: themeColors.background },
      ]}
    >
      <MaintenanceContent />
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
