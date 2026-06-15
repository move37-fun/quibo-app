/**
 * Deprecated no-op plugin.
 *
 * This plugin previously injected custom iOS UIScene/AppDelegate startup code.
 * It caused non-idempotent AppDelegate patching and duplicate method declarations
 * across repeated prebuild runs. Keep as a no-op for compatibility with any stale
 * references while Expo default iOS lifecycle is the supported path.
 */

function withIosSceneLifecycle(config) {
  return config;
}

module.exports = withIosSceneLifecycle;
