/**
 * Error fallback screen shown when an unhandled error crashes the app.
 * Used by Sentry's ErrorBoundary to display a user-friendly message
 * with an option to reload the app.
 *
 * Renders outside LanguageContext (app tree may have crashed), so uses device
 * locale via expo-localization for i18n.
 */
import React from "react";
import { StyleSheet, View } from "react-native";
import { Button, Text } from "react-native-paper";
import * as Localization from "expo-localization";
import * as Updates from "expo-updates";
import { useRouter } from "expo-router";
import { spacing } from "../constants/design";
import { getTranslation } from "../lib/i18n";
import type { LanguageCode } from "../contexts/LanguageContext";

const SUPPORTED_LANGUAGE_CODES: LanguageCode[] = [
  "en",
  "es",
  "fr",
  "de",
  "it",
  "pt",
  "nl",
  "ru",
  "ja",
  "zh",
];

/** Resolve device locale to a supported LanguageCode; fallback to en. */
function getDeviceLanguageCode(): LanguageCode {
  try {
    const locales = Localization.getLocales();
    const code = locales[0]?.languageCode?.toLowerCase();
    if (code && SUPPORTED_LANGUAGE_CODES.includes(code as LanguageCode)) {
      return code as LanguageCode;
    }
  } catch {
    // Ignore; fallback to en
  }
  return "en";
}

interface ErrorFallbackScreenProps {
  /** The error that caused the crash (from Sentry ErrorBoundary; typed unknown to match FallbackRender) */
  error: unknown;
  /** Reset the error boundary and attempt to re-render (from Sentry ErrorBoundary) */
  resetError: () => void;
}

/** Safe route to land on after error recovery (home tab). Avoids re-rendering the crashed route or defaulting to /map. */
const RECOVERY_ROUTE = "/(tabs)" as const;

export function ErrorFallbackScreen({
  error,
  resetError,
}: ErrorFallbackScreenProps) {
  const router = useRouter();
  const translations = getTranslation(getDeviceLanguageCode());

  const handleReload = async () => {
    try {
      if (!__DEV__ && Updates.isEnabled) {
        await Updates.reloadAsync();
      } else {
        // Navigate to safe screen before reset so we don't re-render the crashed route
        router.replace(RECOVERY_ROUTE as any);
        resetError();
      }
    } catch {
      router.replace(RECOVERY_ROUTE as any);
      resetError();
    }
  };

  const handleTryAgain = () => {
    router.replace(RECOVERY_ROUTE as any);
    resetError();
  };

  return (
    <View style={styles.container}>
      <Text variant="headlineMedium" style={styles.title}>
        {translations.common.errorFallbackTitle}
      </Text>
      <Text variant="bodyLarge" style={styles.message}>
        {translations.common.errorFallbackMessage}
      </Text>
      {__DEV__ && (
        <Text variant="bodySmall" style={styles.errorText}>
          {error instanceof Error ? error.message : String(error)}
        </Text>
      )}
      <Button mode="contained" onPress={handleReload} style={styles.button}>
        {translations.common.reloadApp}
      </Button>
      <Button mode="text" onPress={handleTryAgain} style={styles.button}>
        {translations.common.tryAgain}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.xl,
    backgroundColor: "#FCF8FF",
  },
  title: {
    marginBottom: spacing.md,
    textAlign: "center",
  },
  message: {
    marginBottom: spacing.lg,
    textAlign: "center",
    opacity: 0.7,
  },
  errorText: {
    marginBottom: spacing.lg,
    textAlign: "center",
    opacity: 0.5,
    fontFamily: "monospace",
  },
  button: {
    marginTop: spacing.sm,
    minWidth: 200,
  },
});
