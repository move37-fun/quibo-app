/**
 * useDockedToolbarPadding Hook
 *
 * Returns the bottom padding needed when DockedToolbar is visible so content
 * is not hidden behind it. Used with ScrollView contentContainerStyle.
 *
 * Accounts for:
 * - Bottom navigation bar height
 * - DockedToolbar height (padding + button height, M3 ~48dp touch target)
 * - Spacing between toolbar and nav (layout.actionBarOffset)
 *
 * @param extraOffset Optional extra padding for content clearance
 * @returns Total bottom padding when DockedToolbar is visible
 *
 * @example
 * const bottomPadding = useDockedToolbarPadding(spacing.md);
 * <ScrollView contentContainerStyle={{ paddingBottom: bottomPadding }}>
 */
import { layout, spacing } from "../constants/design";
import { useNavigationBarHeight } from "./useNavigationBarHeight";

// DockedToolbar height: vertical padding (md.sys.spacing.sm = 8dp × 2) + button ~48dp
const DOCKED_TOOLBAR_HEIGHT = spacing.sm * 2 + 48;

export interface DockedToolbarPaddingOptions {
  includeNavigationBar?: boolean;
  includeActionBarOffset?: boolean;
}

export function useDockedToolbarPadding(
  extraOffset: number = 0,
  options: DockedToolbarPaddingOptions = {},
): number {
  const includeNavigationBar = options.includeNavigationBar ?? true;
  const includeActionBarOffset = options.includeActionBarOffset ?? true;
  const bottomNavHeight = useNavigationBarHeight({
    includeNavigationBar,
  });
  const actionBarOffset = includeActionBarOffset ? layout.actionBarOffset : 0;

  return (
    bottomNavHeight +
    actionBarOffset +
    DOCKED_TOOLBAR_HEIGHT +
    spacing.sm +
    extraOffset
  );
}
