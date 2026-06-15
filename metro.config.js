const { getDefaultConfig } = require("expo/metro-config");
const { getRewriteRequestUrl } = require("@expo/metro-config/build/rewriteRequestUrl");
const { getConfig } = require("@expo/config");
const { resolveEntryPoint, getMetroServerRoot } = require("@expo/config/paths");
const { withSentryConfig } = require("@sentry/react-native/metro");
const path = require("path");

/**
 * Wrap Expo's rewrite so the first-load bundle request is fixed.
 * Expo only rewrites when the URL contains /.expo/.virtual-metro-entry.bundle?
 * The dev client's first request can be /index.bundle?..., so we never get the
 * real entry (expo-router/entry) or transform.routerRoot → "Unable to resolve ./index".
 * We rewrite any .bundle request that Expo left unchanged to the real entry + params.
 */
function wrapRewriteWithRouterRoot(projectRoot) {
  const expoRewrite = getRewriteRequestUrl(projectRoot);

  return function rewriteRequestUrl(url) {
    const result = expoRewrite(url);

    // Expo already rewrote (e.g. virtual entry → real entry).
    if (result !== url) return result;

    // Not a bundle request.
    if (!url.includes(".bundle")) return result;

    const isRelative = url.startsWith("/");
    const parsed = new URL(url, "https://acme.dev");
    const pathname = parsed.pathname.replace(/\.bundle$/, "");
    const mainModule = pathname.replace(/^\//, "").replace(/\/$/, "") || "index";

    // Only rewrite when the requested entry is "index" or "" (project root).
    // If they're already asking for node_modules/expo-router/entry, don't replace pathname.
    const isDefaultEntry =
      !mainModule || mainModule === "index" || mainModule === ".";

    if (!isDefaultEntry) {
      // Just add transform.routerRoot if missing.
      if (!parsed.searchParams.has("transform.routerRoot")) {
        const routerRoot = getRouterRoot(projectRoot);
        parsed.searchParams.set("transform.routerRoot", routerRoot);
      }
      return isRelative
        ? parsed.pathname + "?" + parsed.searchParams.toString()
        : parsed.toString();
    }

    // Full rewrite: real entry pathname + all transform params (like virtual entry).
    const { pkg, exp } = getConfig(projectRoot, { skipSDKVersionRequirement: true });
    const entry = resolveEntryPoint(projectRoot, {
      platform: parsed.searchParams.get("platform") || "ios",
      pkg,
    });
    if (!entry) return result;

    const serverRoot = getMetroServerRoot(projectRoot);
    const relativeEntry = path
      .relative(serverRoot, entry)
      .replace(/\.[tj]sx?$/, "")
      .split(path.sep)
      .join("/");

    parsed.pathname = "/" + relativeEntry + ".bundle";
    parsed.searchParams.set(
      "transform.routerRoot",
      exp?.extra?.router?.root ?? getRouterRoot(projectRoot)
    );

    return isRelative
      ? parsed.pathname + "?" + parsed.searchParams.toString()
      : parsed.toString();
  };
}

/** Router root: expo.extra.router.root or src/app when present, else app. */
function getRouterRoot(projectRoot) {
  try {
    const { exp } = getConfig(projectRoot, { skipSDKVersionRequirement: true });
    if (exp?.extra?.router?.root) return exp.extra.router.root;
  } catch {
    // ignore
  }
  const fs = require("fs");
  if (fs.existsSync(path.join(projectRoot, "src", "app"))) {
    return path.join("src", "app");
  }
  return "app";
}

const config = getDefaultConfig(__dirname);

config.server = config.server || {};
config.server.rewriteRequestUrl = wrapRewriteWithRouterRoot(__dirname);

// Wrap with Sentry for source map support in error reports.
// Skip for web export: withSentryConfig calls determineDebugIdFromBundleSource(bundleCode)
// which throws when bundleCode is undefined (Metro web serializer can return different structure).
// Web source maps can be uploaded separately via npx sentry-expo-upload-sourcemaps.
const isWebExport = process.env.EXPO_WEB_EXPORT === "1";
module.exports = isWebExport ? config : withSentryConfig(config);
