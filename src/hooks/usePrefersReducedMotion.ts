/**
 * Tracks the platform "reduce motion" / "remove animations" accessibility setting.
 * Used to shorten or skip decorative onboarding animations (intro, spotlight, hints).
 */

import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let cancelled = false;

    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (!cancelled) setReduced(value);
      })
      .catch(() => {
        /* keep default false */
      });

    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (value: boolean) => {
        setReduced(value);
      },
    );

    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, []);

  return reduced;
}
