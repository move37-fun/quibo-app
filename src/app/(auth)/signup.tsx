/**
 * Sign Up Page (redirect)
 *
 * Auth is shown inline on the Profile tab. This route redirects to (tabs)/profile?auth=signup
 * so sign-up opens directly on the Account tab with the sign-up form, not in a full-screen modal.
 * Route: /(auth)/signup
 */
import { useFadeNavigation } from "../../hooks/useFadeNavigation";
import React, { useEffect } from "react";
import { View, StyleSheet, ActivityIndicator } from "react-native";
import { useTheme } from "../../contexts/ThemeContext";

export default function SignUpPage() {
  const router = useFadeNavigation();
  const { themeColors } = useTheme();

  // Auth is handled inline on the Profile tab; redirect with signup mode so the sign-up form is shown.
  useEffect(() => {
    router.replace("/(tabs)/profile?auth=signup");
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
