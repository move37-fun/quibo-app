/**
 * Shared test wrapper: PaperProvider + SafeAreaProvider.
 * Use for screen smoke tests that need theme and safe area insets.
 * Contexts (Theme, Language, NavigationBar) should be mocked at the test file level
 * when testing individual screens to avoid pulling in full app state.
 */

import React from "react";
import { MD3LightTheme, PaperProvider } from "react-native-paper";
import { SafeAreaProvider } from "react-native-safe-area-context";

const defaultPaperTheme = {
  ...MD3LightTheme,
  colors: {
    ...MD3LightTheme.colors,
    background: "#fff",
    surface: "#fff",
    onSurface: "#111",
    onSurfaceVariant: "#666",
    surfaceContainerLow: "#f5f5f5",
  },
};

export function renderWithProviders(children: React.ReactNode) {
  return (
    <PaperProvider theme={defaultPaperTheme}>
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 47, left: 0, right: 0, bottom: 34 },
        }}
      >
        {children}
      </SafeAreaProvider>
    </PaperProvider>
  );
}
