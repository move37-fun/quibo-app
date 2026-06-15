/**
 * Haptic feedback helper. No-ops on web and in try/catch so unsupported platforms don't break.
 * Use for tab presses, pull-to-refresh, compass arrival, destructive actions, swipe/drag.
 */
import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

function isHapticsSupported(): boolean {
  return Platform.OS !== "web";
}

/** Light impact (e.g. tab switch, selection). */
export function selectionAsync(): void {
  if (!isHapticsSupported()) return;
  try {
    void Haptics.selectionAsync();
  } catch {
    // Ignore on unsupported platforms or when haptics fail
  }
}

/** Light impact (e.g. pull-to-refresh, button tap). */
export function impactLight(): void {
  if (!isHapticsSupported()) return;
  try {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } catch {
    // Ignore
  }
}

/** Medium impact (e.g. compass arrival, destructive confirm). */
export function impactMedium(): void {
  if (!isHapticsSupported()) return;
  try {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  } catch {
    // Ignore
  }
}
