/**
 * Sentry error reporting configuration
 *
 * Centralizes Sentry initialization, EAS Update tagging, and user context helpers.
 * Call initSentry() at app startup before any component renders.
 */
import * as Sentry from "@sentry/react-native";
import * as Updates from "expo-updates";

const SENTRY_DSN = process.env.EXPO_PUBLIC_SENTRY_DSN ?? "";

/**
 * Initialize Sentry error reporting.
 * Should be called at the very top of _layout.tsx before any component code.
 */
export function initSentry() {
  if (!SENTRY_DSN) {
    if (__DEV__) {
      console.log("⚠️ Sentry DSN not configured, error reporting disabled");
    }
    return;
  }

  Sentry.init({
    dsn: SENTRY_DSN,
    // Only capture errors in production; set enabled: true to test locally
    enabled: !__DEV__,
    // Don't send PII by default; we explicitly set user after auth
    sendDefaultPii: false,
    // Sample 10% of transactions for performance monitoring
    tracesSampleRate: 0.1,
    // Attach release info for better error grouping
    release: Updates.runtimeVersion ?? undefined,
  });

  // Tag scope with EAS Update info for OTA debugging
  tagWithUpdateInfo();
}

/**
 * Tag Sentry scope with EAS Update metadata.
 * Helps identify which update version caused an error.
 */
function tagWithUpdateInfo() {
  const scope = Sentry.getGlobalScope();
  scope.setTag("expo-update-id", Updates.updateId ?? "embedded");
  scope.setTag("expo-is-embedded-update", String(Updates.isEmbeddedLaunch));

  // Add update group info if available (from EAS Update manifest)
  const manifest = Updates.manifest;
  if (manifest && "metadata" in manifest) {
    const metadata = manifest.metadata as Record<string, unknown> | undefined;
    const updateGroup = metadata?.updateGroup;
    if (typeof updateGroup === "string") {
      scope.setTag("expo-update-group-id", updateGroup);
    }
  }
}

/**
 * Set the current user in Sentry for error attribution.
 * Call after successful sign-in or session restore.
 */
export function setSentryUser(user: { id: string; email?: string | null }) {
  Sentry.setUser({
    id: user.id,
    email: user.email ?? undefined,
  });
}

/**
 * Clear user from Sentry scope.
 * Call on sign-out.
 */
export function clearSentryUser() {
  Sentry.setUser(null);
}

/**
 * Add a breadcrumb to Sentry for debugging context.
 * Breadcrumbs appear in error reports showing what happened before the crash.
 */
export function addSentryBreadcrumb(
  category: string,
  message: string,
  level: "info" | "warning" | "error" = "info",
  data?: Record<string, unknown>
) {
  Sentry.addBreadcrumb({
    category,
    message,
    level,
    data,
  });
}

// Re-export Sentry's ErrorBoundary for use in _layout.tsx
export { ErrorBoundary } from "@sentry/react-native";
