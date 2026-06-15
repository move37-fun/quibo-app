#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const appJsonPath = path.join(root, "app.json");
const deprecatedPluginEntry = "./plugins/withIosSceneLifecycle";
const metroFallbackPluginEntry = "./plugins/withIosMetroLocalhostFallback";
const pluginPath = path.join(root, "plugins", "withIosSceneLifecycle.js");

/** Expo prebuild iOS folder name: expo.name with non-alphanumeric chars removed (e.g. "App Starter" → AppStarter). */
function getIosProjectName(expoName) {
  return (expoName || "App").replace(/[^a-zA-Z0-9]/g, "");
}

const metroLocalhostMarker = "// EXPO_CONFIG_PLUGIN_METRO_LOCALHOST_FALLBACK";
const metroLocalhostRequiredSubstrings = [
  metroLocalhostMarker,
  "guessPackagerHost",
  'isPackagerRunning("localhost")',
  'packagerHost: "localhost"',
];
const bundledHostRequiredSubstrings = [
  'Bundle.main.path(forResource: "ip", ofType: "txt")',
  "String(contentsOfFile: path, encoding: .utf8)",
  ".trimmingCharacters(in: .whitespacesAndNewlines)",
  "if metroURL == nil, let bundledHost = bundledIpTxtValue, !bundledHost.isEmpty",
  "packagerHost: bundledHost",
];

function fail(message) {
  console.error(`[ios-startup-guard] ${message}`);
  process.exit(1);
}

function readFileIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return fs.readFileSync(filePath, "utf8");
}

const appJsonRaw = readFileIfExists(appJsonPath);
if (!appJsonRaw) fail("app.json not found");

const appJson = JSON.parse(appJsonRaw);
const iosProjectName = getIosProjectName(appJson?.expo?.name);
const appDelegatePath = path.join(root, "ios", iosProjectName, "AppDelegate.swift");
const plugins = appJson?.expo?.plugins ?? [];
const hasDeprecatedPlugin = plugins.some((entry) => entry === deprecatedPluginEntry);
if (hasDeprecatedPlugin) {
  fail(
    `deprecated plugin "${deprecatedPluginEntry}" is still enabled in app.json; use Expo default iOS lifecycle`
  );
}
const hasMetroFallbackPlugin = plugins.some((entry) => entry === metroFallbackPluginEntry);
if (!hasMetroFallbackPlugin) {
  fail(
    `required plugin "${metroFallbackPluginEntry}" is missing in app.json; iOS startup fallback guard cannot run`
  );
}

const pluginRaw = readFileIfExists(pluginPath);
if (pluginRaw) {
  const isNoopPlugin =
    pluginRaw.includes("Deprecated no-op plugin") &&
    pluginRaw.includes("return config;");
  if (!isNoopPlugin) {
    fail(
      "plugins/withIosSceneLifecycle.js is not the expected no-op implementation"
    );
  }
}

const appDelegateRaw = readFileIfExists(appDelegatePath);
if (appDelegateRaw) {
  for (const s of metroLocalhostRequiredSubstrings) {
    if (!appDelegateRaw.includes(s)) {
      fail(
        `AppDelegate.swift must include Metro localhost fallback (withIosMetroLocalhostFallback). Missing: ${JSON.stringify(s)}`
      );
    }
  }
  for (const s of bundledHostRequiredSubstrings) {
    if (!appDelegateRaw.includes(s)) {
      fail(
        `AppDelegate.swift must include bundled ip.txt fallback (withIosMetroLocalhostFallback). Missing: ${JSON.stringify(s)}`
      );
    }
  }

  const localhostBlockIndex = appDelegateRaw.indexOf('if metroURL == nil, localhostRunning {');
  const bundledHostBlockIndex = appDelegateRaw.indexOf(
    "if metroURL == nil, let bundledHost = bundledIpTxtValue, !bundledHost.isEmpty {"
  );
  const returnIndex = appDelegateRaw.indexOf("return metroURL");
  if (localhostBlockIndex === -1 || bundledHostBlockIndex === -1 || returnIndex === -1) {
    fail("unable to verify fallback order in AppDelegate.swift");
  }
  if (!(localhostBlockIndex < bundledHostBlockIndex && bundledHostBlockIndex < returnIndex)) {
    fail(
      "AppDelegate.swift fallback order is invalid: expected localhost fallback, then bundled ip.txt fallback, then return"
    );
  }

  const signatures = [
    "static var launchBundleURL: URL?",
    "func startReactNativeIn(window: UIWindow, launchBundleURL url: URL? = nil, initialURL: URL? = nil)",
    "configurationForConnecting connectingSceneSession: UISceneSession",
  ];

  signatures.forEach((signature) => {
    const matches = appDelegateRaw.split(signature).length - 1;
    if (matches > 1) fail(`duplicate AppDelegate signature detected: ${signature}`);
  });
}

console.log("[ios-startup-guard] ok");
