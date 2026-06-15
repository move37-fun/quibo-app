import React, { createContext, useCallback, useMemo } from "react";
import { View } from "react-native";

type FadeNavigationContextValue = {
  runFadeOut: (onComplete: () => void) => void;
};

const FadeNavigationContext = createContext<FadeNavigationContextValue | null>(
  null,
);

/**
 * Provides navigation context. Fade animation is disabled—runFadeOut runs the
 * callback immediately so all navigation (including tab switches) is instant.
 */
export function FadeNavigationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const runFadeOut = useCallback((onComplete: () => void) => {
    onComplete();
  }, []);

  const value = useMemo(() => ({ runFadeOut }), [runFadeOut]);

  return (
    <FadeNavigationContext.Provider value={value}>
      <View style={{ flex: 1 }}>{children}</View>
    </FadeNavigationContext.Provider>
  );
}

export function useFadeNavigationContext() {
  return React.useContext(FadeNavigationContext);
}
