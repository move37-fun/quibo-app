/**
 * Default stack screen options. Transitions are instant (animation: none) for faster
 * perceived performance; override per-screen if a specific transition is needed.
 */
export const DEFAULT_STACK_SCREEN_OPTIONS = {
  headerShown: false,
  presentation: 'card',
  gestureEnabled: true,
  gestureDirection: 'horizontal',
  animation: 'none',
} as const;
