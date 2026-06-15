/**
 * Home tab — minimal placeholder screen for the app starter template.
 */
import React from "react";
import { StyleSheet, View } from "react-native";
import { useAuth } from "../../contexts/AuthContext";
import { useTheme } from "../../contexts/ThemeContext";
import { SkeletonCircle, SkeletonLine } from "../../components/Skeleton";
import { iconSize, spacing } from "../../constants/design";
import { HomeScreen } from "../../screens/home";

export default function HomeTab() {
  const { isLoading: authLoading } = useAuth();
  const { themeColors } = useTheme();

  if (authLoading) {
    return (
      <View
        style={[
          styles.loadingContainer,
          { backgroundColor: themeColors.background },
        ]}
      >
        <SkeletonCircle size={iconSize.xl} style={{ marginBottom: spacing.md }} />
        <SkeletonLine height={14} width={180} style={{ marginBottom: spacing.sm }} />
        <SkeletonLine height={12} width={140} />
      </View>
    );
  }

  return <HomeScreen />;
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
});
