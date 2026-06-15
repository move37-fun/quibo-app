/**
 * useNavigationBarHeight Hook
 *
 * Custom hook that calculates and returns the height of the navigation bar
 * including safe area insets. This is useful for adding padding to screen content
 * to ensure it's not hidden behind the navigation bar.
 *
 * @returns The total height of the navigation bar (including safe area insets)
 *
 * @example
 * const navBarHeight = useNavigationBarHeight();
 * <ScrollView contentContainerStyle={{ paddingBottom: navBarHeight }}>
 */
import { useSegments } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getNavigationBarHeight } from "../components/navigation";

interface NavigationBarHeightOptions {
  includeNavigationBar?: boolean;
}

export function useNavigationBarHeight(
  options: NavigationBarHeightOptions = {},
): number {
  const insets = useSafeAreaInsets();
  const segments = useSegments();
  const isInTabs = segments?.[0] === "(tabs)";
  const safeAreaBottom = insets.bottom ?? 0;
  const includeNavigationBar = options.includeNavigationBar ?? true;
  const navigationBarHeight = getNavigationBarHeight(insets);
  const resolvedHeight =
    !isInTabs || !includeNavigationBar ? safeAreaBottom : navigationBarHeight;

  return resolvedHeight;
}
