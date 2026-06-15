/**
 * Expo config plugin: ensures ReactNativeDelegate.bundleURL() uses both localhost and bundled ip.txt
 * fallbacks when RCTBundleURLProvider returns nil. Idempotent; safe to run on every prebuild.
 * See scripts/check-ios-startup-guard.mjs.
 */

const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('@expo/config-plugins');

const MARKER = '// EXPO_CONFIG_PLUGIN_METRO_LOCALHOST_FALLBACK';

/** Expo/RN default DEBUG branch (single return). */
const DEFAULT_DEBUG_RETURN_RE = new RegExp(
  [
    '(#if DEBUG\\s*\\n)',
    '\\s*return RCTBundleURLProvider\\.sharedSettings\\(\\)\\.jsBundleURL\\(forBundleRoot: "\\.expo/\\.virtual-metro-entry"\\)\\s*\\n',
  ].join(''),
  'm'
);

const PATCHED_DEBUG_BODY = `    ${MARKER}
    let settings = RCTBundleURLProvider.sharedSettings()
    let localhostRunning = RCTBundleURLProvider.isPackagerRunning("localhost")
    let bundledIpTxtPath = Bundle.main.path(forResource: "ip", ofType: "txt")
    let bundledIpTxtValue = bundledIpTxtPath.flatMap { path in
      (try? String(contentsOfFile: path, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // RCT's \`guessPackagerHost\` only probes \`ip.txt\` OR localhost — not both. A stale \`ip.txt\` LAN IP can make
    // \`packagerServerHostPort\` empty while Metro is still reachable at localhost.
    var metroURL = settings.jsBundleURL(forBundleRoot: ".expo/.virtual-metro-entry")
    if metroURL == nil, localhostRunning {
      metroURL = RCTBundleURLProvider.jsBundleURL(
        forBundleRoot: ".expo/.virtual-metro-entry",
        packagerHost: "localhost",
        enableDev: settings.enableDev,
        enableMinification: settings.enableMinification,
        inlineSourceMap: settings.inlineSourceMap
      )
    }
    // On physical devices, \`jsBundleURL\` can return nil when its status probe fails transiently
    // even though Metro is reachable. Fall back to bundled ip.txt host to avoid "No URL" startup failures.
    if metroURL == nil, let bundledHost = bundledIpTxtValue, !bundledHost.isEmpty {
      metroURL = RCTBundleURLProvider.jsBundleURL(
        forBundleRoot: ".expo/.virtual-metro-entry",
        packagerHost: bundledHost,
        enableDev: settings.enableDev,
        enableMinification: settings.enableMinification,
        inlineSourceMap: settings.inlineSourceMap
      )
    }
    return metroURL
`;

function patchAppDelegateContents(contents) {
  if (contents.includes(MARKER)) {
    return { contents, changed: false };
  }

  if (contents.match(DEFAULT_DEBUG_RETURN_RE)) {
    const next = contents.replace(DEFAULT_DEBUG_RETURN_RE, `$1${PATCHED_DEBUG_BODY}\n`);
    return { contents: next, changed: true };
  }

  // Same logic already present from a manual edit before the marker existed — insert marker only.
  if (
    contents.includes('guessPackagerHost') &&
    contents.includes('isPackagerRunning("localhost")') &&
    contents.includes('RCTBundleURLProvider.jsBundleURL') &&
    contents.includes('Bundle.main.path(forResource: "ip", ofType: "txt")') &&
    contents.includes("packagerHost: bundledHost")
  ) {
    const next = contents.replace(/(#if DEBUG\s*\n)/, `$1    ${MARKER}\n`);
    if (next === contents) {
      throw new Error(
        '[withIosMetroLocalhostFallback] Could not insert marker after #if DEBUG (unexpected format).'
      );
    }
    return { contents: next, changed: true };
  }

  throw new Error(
    '[withIosMetroLocalhostFallback] AppDelegate.swift has no Metro localhost fallback and does not match the ' +
      'expected default `bundleURL` DEBUG one-liner. Update this plugin after an Expo SDK upgrade if templates changed.'
  );
}

/** Expo prebuild iOS folder name: expo.name with non-alphanumeric chars removed (e.g. "App Starter" → AppStarter). */
function getIosProjectName(expoName) {
  return (expoName || 'App').replace(/[^a-zA-Z0-9]/g, '');
}

function withIosMetroLocalhostFallback(config) {
  return withDangerousMod(config, [
    'ios',
    async (cfg) => {
      const iosProjectName = getIosProjectName(cfg.name);
      const appDelegatePath = path.join(
        cfg.modRequest.platformProjectRoot,
        iosProjectName,
        'AppDelegate.swift'
      );

      let contents;
      try {
        contents = await fs.promises.readFile(appDelegatePath, 'utf8');
      } catch (e) {
        console.warn(
          `[withIosMetroLocalhostFallback] Skip: ${appDelegatePath} not found (${e.code || e.message}).`
        );
        return cfg;
      }

      const { contents: next, changed } = patchAppDelegateContents(contents);
      if (changed) {
        await fs.promises.writeFile(appDelegatePath, next, 'utf8');
      }
      return cfg;
    },
  ]);
}

module.exports = withIosMetroLocalhostFallback;
