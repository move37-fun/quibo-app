/**
 * Sign In Page (redirect)
 *
 * Auth is shown inline on the Profile tab. This route redirects to (tabs)/profile
 * so sign-in/sign-up always happens there, not in a full-screen modal.
 * Route: /(auth)/signin
 */
import { useFadeNavigation } from "../../hooks/useFadeNavigation";
import React, { useEffect } from "react";
import { View, StyleSheet, ActivityIndicator } from "react-native";
import { useTheme } from "../../contexts/ThemeContext";

export default function SignInPage() {
  const router = useFadeNavigation();
  const { themeColors } = useTheme();

  // Auth is handled inline on the Profile tab; redirect so user lands there instead of a standalone auth screen.
  useEffect(() => {
    router.replace("/(tabs)/profile");
  }, [router]);

  return (
    <View style={[styles.container, { backgroundColor: themeColors.background }]}>
      <ActivityIndicator size="large" color={themeColors.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: "center", alignItems: "center" },
});
