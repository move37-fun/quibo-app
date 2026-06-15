/**
 * Schedules work to run when the JS thread is idle (or after a timeout).
 *
 * Replaces React Native's deprecated InteractionManager.runAfterInteractions.
 * Uses requestIdleCallback / cancelIdleCallback when available, and falls back
 * to setTimeout / clearTimeout on older runtimes.
 */

export interface RunAfterInteractionsHandle {
  cancel: () => void;
}

interface RunAfterInteractionsOptions {
  timeout?: number;
}

export function runAfterInteractions(
  callback: () => void,
  options?: RunAfterInteractionsOptions,
): RunAfterInteractionsHandle {
  const timeout = options?.timeout ?? 100;
  const globalAny = globalThis as any;
  const hasIdleCallbacks =
    typeof globalAny.requestIdleCallback === "function" &&
    typeof globalAny.cancelIdleCallback === "function";

  if (hasIdleCallbacks) {
    const id: number = globalAny.requestIdleCallback(callback, { timeout });
    return {
      cancel: () => {
        globalAny.cancelIdleCallback(id);
      },
    };
  }

  const id = setTimeout(callback, 0);
  return {
    cancel: () => {
      clearTimeout(id);
    },
  };
}

