/**
 * Root layout: theme, auth, i18n, and expo-router stack for the app starter template.
 */
import {
  Roboto_300Light,
  Roboto_400Regular,
  Roboto_500Medium,
  Roboto_700Bold,
  useFonts,
} from "@expo-google-fonts/roboto";
import { Stack } from "expo-router";
import Head from "expo-router/head";
import React, { useEffect, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Provider as PaperProvider, Portal } from "react-native-paper";
import {
  SafeAreaProvider,
  initialWindowMetrics,
} from "react-native-safe-area-context";
import * as SplashScreen from "expo-splash-screen";
import { StaticSplashScreen } from "../components/splash/StaticSplashScreen";
import { TrueSheetProviderWrapper } from "../components/sheets/TrueSheetProviderWrapper";
import { APP_PUBLIC_URL, OG_IMAGE_URL } from "../constants/app";
import { DEFAULT_STACK_SCREEN_OPTIONS } from "../constants/navigation";
import { AuthDeepLinkNavigator } from "../components/AuthDeepLinkNavigator";
import { AuthProvider } from "../contexts/AuthContext";
import { EntitlementProvider } from "../contexts/EntitlementContext";
import { LanguageProvider } from "../contexts/LanguageContext";
import { NavigationBarVisibilityProvider } from "../contexts/NavigationBarVisibilityContext";
import { ThemeProvider, useTheme } from "../contexts/ThemeContext";
import { captureInitialUrl } from "../lib/linkingBootstrap";
import { ErrorBoundary, initSentry } from "../lib/sentry";
import { ErrorFallbackScreen } from "../components/ErrorFallbackScreen";
import "./console-shim";

initSentry();

const SPLASH_ICON_LIGHT_THEME = require("../../assets/icons/splash-icon-dark.png");
const SPLASH_ICON_DARK_THEME = require("../../assets/icons/splash-icon-light.png");

const DEFAULT_DESCRIPTION =
  "Tax Back — Expo, React Native, TypeScript, Supabase, and Material Design 3.";

function RootLayoutContent() {
  const { themeColors, paperTheme, isDark } = useTheme();

  const [fontsLoaded] = useFonts({
    Roboto_300Light,
    Roboto_400Regular,
    Roboto_500Medium,
    Roboto_700Bold,
  });

  useEffect(() => {
    captureInitialUrl();
  }, []);

  useEffect(() => {
    if (Platform.OS === "web") return;
    void SplashScreen.preventAutoHideAsync();
  }, []);

  const splashDelayMs = Platform.OS === "web" ? 0 : 300;
  const [splashMinTimeElapsed, setSplashMinTimeElapsed] = useState(false);
  useEffect(() => {
    if (!fontsLoaded) return;
    const t = setTimeout(() => setSplashMinTimeElapsed(true), splashDelayMs);
    return () => clearTimeout(t);
  }, [fontsLoaded, splashDelayMs]);

  useEffect(() => {
    if (Platform.OS === "web" || !fontsLoaded || !splashMinTimeElapsed) return;
    void SplashScreen.hideAsync();
  }, [fontsLoaded, splashMinTimeElapsed]);

  if (!fontsLoaded || !splashMinTimeElapsed) {
    return (
      <View style={styles.loadingContainer}>
        <StaticSplashScreen
          logoSource={isDark ? SPLASH_ICON_DARK_THEME : SPLASH_ICON_LIGHT_THEME}
          backgroundColor={themeColors.background}
        />
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={styles.gestureRoot}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics ?? undefined}>
        <TrueSheetProviderWrapper>
          <PaperProvider theme={paperTheme}>
            <Portal.Host>
              <AuthProvider>
                <AuthDeepLinkNavigator />
                <LanguageProvider>
                  <EntitlementProvider>
                    <NavigationBarVisibilityProvider>
                      <Stack screenOptions={DEFAULT_STACK_SCREEN_OPTIONS} />
                    </NavigationBarVisibilityProvider>
                  </EntitlementProvider>
                </LanguageProvider>
              </AuthProvider>
            </Portal.Host>
          </PaperProvider>
        </TrueSheetProviderWrapper>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default function RootLayout() {
  return (
    <ErrorBoundary fallback={ErrorFallbackScreen}>
      <ThemeProvider>
        {Platform.OS === "web" && (
          <Head>
            <title>Tax Back</title>
            <meta name="description" content={DEFAULT_DESCRIPTION} />
            <meta property="og:title" content="Tax Back" />
            <meta property="og:description" content={DEFAULT_DESCRIPTION} />
            <meta property="og:image" content={OG_IMAGE_URL} />
            <meta property="og:url" content={APP_PUBLIC_URL} />
            <meta property="og:type" content="website" />
            <meta name="twitter:card" content="summary_large_image" />
            <meta name="twitter:image" content={OG_IMAGE_URL} />
          </Head>
        )}
        <RootLayoutContent />
      </ThemeProvider>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  gestureRoot: { flex: 1 },
  loadingContainer: { flex: 1 },
});
