// expo-updates is enabled for store builds. EAS Update was previously disabled due to a TestFlight
// launchAssetUrl nil crash; re-test on real preview/production builds. Emergency off: set
// EXPO_PUBLIC_UPDATES_ENABLED=false in eas.json env for the profile.
module.exports = ({ config }) => {
  const updatesEnabled = process.env.EXPO_PUBLIC_UPDATES_ENABLED !== "false";
  const resolvedUpdatesChannel =
    process.env.EXPO_PUBLIC_UPDATES_CHANNEL ??
    process.env.EAS_UPDATE_CHANNEL ??
    (process.env.EAS_BUILD_PROFILE === "production" ? "production" : "preview");
  const googleMapsAndroidApiKey =
    process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY ?? "";
  // Expo may pass { expo: {...} } (from app.json) or the expo object directly.
  const baseExpo = config.expo ?? config;
  const plugins = Array.isArray(baseExpo.plugins)
    ? baseExpo.plugins.filter((plugin) => plugin !== "expo-build-properties")
    : [];

  // Keep RN iOS pods source-built so Expo-generated builds do not load RCTSwiftUI twice.
  const expoBuildPropertiesIndex = plugins.findIndex((plugin) =>
    Array.isArray(plugin) ? plugin[0] === "expo-build-properties" : false,
  );
  if (expoBuildPropertiesIndex >= 0) {
    const [, existingOptions] = plugins[expoBuildPropertiesIndex];
    plugins[expoBuildPropertiesIndex] = [
      "expo-build-properties",
      {
        ...existingOptions,
        ios: {
          ...existingOptions?.ios,
          buildReactNativeFromSource: true,
        },
      },
    ];
  }

  return {
    ...config,
    expo: {
      ...baseExpo,
      plugins,
      updates: {
        ...baseExpo.updates,
        enabled: updatesEnabled,
        // Local Xcode runs may miss EAS channel context; set header explicitly to avoid 400 "channel-name" errors.
        requestHeaders: {
          ...baseExpo.updates?.requestHeaders,
          "expo-channel-name": resolvedUpdatesChannel,
        },
      },
      android: {
        ...baseExpo.android,
        config: {
          ...baseExpo.android?.config,
          googleMaps: {
            apiKey: googleMapsAndroidApiKey,
          },
        },
      },
    },
  };
};
