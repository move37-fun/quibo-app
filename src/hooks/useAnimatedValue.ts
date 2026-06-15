import { useState } from "react";
import { Animated } from "react-native";

/**
 * Returns one stable `Animated.Value` per component mount.
 *
 * Uses a `useState` lazy initializer so the instance is created once per mount in a way
 * React Compiler models reliably. Avoid `useRef(null)` + assigning `ref.current` during render:
 * that pattern can produce invalid nodes (missing `_listeners`) when `experiments.reactCompiler`
 * is on in app.json, leading to `_listeners.forEach` crashes during `Animated.timing` /
 * native-driver updates.
 *
 * `initialValue` is only applied on first mount; update the value with `setValue` when props
 * change (same contract as before). Holding the same `Animated.Value` reference in state is
 * not the same as replacing state each frame—we never swap the instance after mount.
 */
export function useAnimatedValue(initialValue: number): Animated.Value {
  const [value] = useState(() => new Animated.Value(initialValue));
  return value;
}
