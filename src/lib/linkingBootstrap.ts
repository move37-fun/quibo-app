/**
 * Captures the app launch URL as early as possible so it can be processed after
 * the splash screen. On some platforms, Linking.getInitialURL() returns null if
 * called late; starting the Promise on first mount (before splash delay) avoids that.
 * Uses expo-linking for consistency with Expo's native linking module.
 */
import * as Linking from 'expo-linking';

let initialUrlPromise: Promise<string | null> | null = null;

const LINKING_LOG_PREFIX = '[Linking]';

/** Call once on root mount to start fetching the initial URL before splash finishes. */
export function captureInitialUrl(): void {
  if (initialUrlPromise === null) {
    console.log(`${LINKING_LOG_PREFIX} captureInitialUrl() called, calling getInitialURL()...`);
    initialUrlPromise = Linking.getInitialURL();
    initialUrlPromise.then((url) => {
      console.log(
        `${LINKING_LOG_PREFIX} getInitialURL() resolved:`,
        url ? `${url.substring(0, 100)}${url.length > 100 ? '...' : ''}` : null
      );
    });
  }
}

/** Returns the same Promise as capture; use in AuthContext so the early-captured URL is used. */
export function getCapturedInitialUrl(): Promise<string | null> {
  if (initialUrlPromise === null) {
    console.log(`${LINKING_LOG_PREFIX} getCapturedInitialUrl() called but no promise yet, creating one`);
    initialUrlPromise = Linking.getInitialURL();
    initialUrlPromise.then((url) => {
      console.log(
        `${LINKING_LOG_PREFIX} getInitialURL() (late) resolved:`,
        url ? `${url.substring(0, 100)}${url.length > 100 ? '...' : ''}` : null
      );
    });
  }
  return initialUrlPromise;
}
