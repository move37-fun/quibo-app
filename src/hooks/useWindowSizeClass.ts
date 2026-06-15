/**
 * useWindowSizeClass
 *
 * Returns the current M3 window size class (width + height) from the window
 * dimensions. Use for adaptive layout (e.g. single vs two-pane, nav rail vs bottom nav).
 * Dimensions from useWindowDimensions() are in logical pixels (dp on native; use as-is on web).
 *
 * Memoizes the return value so consumers only re-render when the size class actually
 * changes (e.g. crossing a breakpoint), not on every dimension tick. Reduces CPU/GPU
 * load on web when resize events fire frequently (e.g. dev tools, zoom).
 *
 * @see https://m3.material.io/foundations/adaptive-design/overview
 * @see https://developer.android.com/develop/ui/views/layout/use-window-size-classes
 */
import { useMemo } from "react";
import { useWindowDimensions } from "react-native";
import {
  computeWindowSizeClass,
  type WindowSizeClass,
} from "../constants/design";

export function useWindowSizeClass(): WindowSizeClass {
  const { width, height } = useWindowDimensions();
  const sizeClass = computeWindowSizeClass(width, height);
  // Only return a new object when the size class (breakpoint) changes, not on every dimension tick.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally depend on breakpoint values only so we don't re-run on every dimension tick
  return useMemo(() => sizeClass, [sizeClass.width, sizeClass.height]);
}
