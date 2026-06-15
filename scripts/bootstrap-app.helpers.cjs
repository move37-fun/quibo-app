/**
 * Pure helpers for bootstrap-app.mjs (identity rename after forking the template).
 * CommonJS so Jest can import helpers in unit tests; bootstrap-app.mjs imports this module.
 */

/** Template sentinel values — must match app-starter defaults. */
const TEMPLATE = {
  slug: "app-starter",
  displayName: "App Starter",
  scheme: "appstarter",
  bundleId: "com.example.appstarter",
  publicUrl: "https://example.com",
  sentryOrg: "app-starter",
  sentryProject: "app-starter",
  iosExportDir: "/tmp/app-starter-ios-export",
};

const SLUG_RE = /^[a-z][a-z0-9-]*$/;
const BUNDLE_RE = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]+)*$/;

/** URL scheme from Expo slug (no hyphens). */
function deriveScheme(slug) {
  return slug.replace(/-/g, "").toLowerCase();
}

/** Expo prebuild iOS folder name (matches check-ios-startup-guard.mjs). */
function deriveIosProjectName(displayName) {
  return (displayName || "App").replace(/[^a-zA-Z0-9]/g, "");
}

/** Hostnames for associated domains and Android intent filters. */
function deriveHosts(publicUrl) {
  const url = new URL(publicUrl);
  const host = url.hostname;
  if (!host) {
    throw new Error("bootstrap-app: URL must include a hostname");
  }
  return {
    host,
    wwwHost: `www.${host}`,
    developHost: `develop.${host}`,
    publicUrl: url.origin,
  };
}

function validateSlug(slug) {
  if (!SLUG_RE.test(slug)) {
    throw new Error(
      `bootstrap-app: invalid slug "${slug}" (use lowercase letters, numbers, hyphens; start with a letter)`,
    );
  }
}

function validateBundle(bundle) {
  if (!BUNDLE_RE.test(bundle)) {
    throw new Error(
      `bootstrap-app: invalid bundle id "${bundle}" (use reverse-DNS, e.g. com.company.app)`,
    );
  }
}

function validatePublicUrl(publicUrl) {
  let url;
  try {
    url = new URL(publicUrl);
  } catch {
    throw new Error(`bootstrap-app: invalid URL "${publicUrl}"`);
  }
  if (url.protocol !== "https:") {
    throw new Error("bootstrap-app: --url must use https://");
  }
  if (!url.hostname) {
    throw new Error("bootstrap-app: --url must include a hostname");
  }
  return url.origin;
}

function validateScheme(scheme) {
  if (!/^[a-z][a-z0-9]*$/.test(scheme)) {
    throw new Error(
      `bootstrap-app: derived scheme "${scheme}" is invalid (check --slug)`,
    );
  }
}

/** True when repo still has template Expo slug. */
function isTemplateIdentity(appJson) {
  return appJson?.expo?.slug === TEMPLATE.slug;
}

/**
 * Ordered replacement pairs for allowlisted text files (longer tokens first).
 * @param {{ name: string; slug: string; bundle: string; url: string; scheme: string; sentryProject: string }} config
 */
function buildReplacementMap(config) {
  const { name, slug, bundle, url, scheme, sentryProject } = config;
  const { host, wwwHost, developHost, publicUrl } = deriveHosts(url);

  return [
    [TEMPLATE.iosExportDir, `/tmp/${slug}-ios-export`],
    ["https://example.com", publicUrl],
    ["www.example.com", wwwHost],
    ["develop.example.com", developHost],
    [TEMPLATE.bundleId, bundle],
    [TEMPLATE.displayName, name],
    [TEMPLATE.scheme, scheme],
    [TEMPLATE.sentryOrg, sentryProject],
    [TEMPLATE.sentryProject, sentryProject],
    [TEMPLATE.slug, slug],
    ["example.com", host],
  ];
}

/** Apply ordered string replacements (first match wins per pass). */
function applyReplacements(content, pairs) {
  let result = content;
  for (const [from, to] of pairs) {
    if (from === to) continue;
    result = result.split(from).join(to);
  }
  return result;
}

/** Update only common.appName and common.allRightsReserved in en.ts. */
function patchEnTs(content, displayName) {
  const escaped = displayName.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  let out = content;
  out = out.replace(/appName:\s*"[^"]*"/, `appName: "${escaped}"`);
  out = out.replace(
    /allRightsReserved:\s*"[^"]*"/,
    `allRightsReserved: "${escaped}. All rights reserved."`,
  );
  return out;
}

/** Web/marketing description suffix kept after display name. */
function buildMarketingDescription(displayName) {
  return `${displayName} — Expo, React Native, TypeScript, Supabase, and Material Design 3.`;
}

function buildHtmlDescription(displayName) {
  return `${displayName} is a cross-platform Expo template with auth, settings, i18n, and Material Design 3 components.`;
}

/**
 * Structured edits for app.json.
 * @param {object} appJson
 * @param {{ name: string; slug: string; bundle: string; url: string; scheme: string; sentryProject: string; resetVersion: boolean }} config
 */
function patchAppJson(appJson, config) {
  const { name, slug, bundle, url, scheme, sentryProject, resetVersion } =
    config;
  const { host, wwwHost, developHost } = deriveHosts(url);
  const next = structuredClone(appJson);

  next.expo.name = name;
  next.expo.slug = slug;
  next.expo.scheme = scheme;
  if (resetVersion) {
    next.expo.version = "1.0.0";
  }

  next.expo.ios.bundleIdentifier = bundle;
  next.expo.ios.associatedDomains = [
    `applinks:${host}`,
    `applinks:${wwwHost}`,
    `applinks:${developHost}`,
  ];

  if (next.expo.ios.infoPlist?.NSLocalNetworkUsageDescription) {
    next.expo.ios.infoPlist.NSLocalNetworkUsageDescription =
      next.expo.ios.infoPlist.NSLocalNetworkUsageDescription.replace(
        TEMPLATE.displayName,
        name,
      );
  }

  next.expo.android.package = bundle;
  const intentFilter = next.expo.android.intentFilters?.[0];
  if (intentFilter?.data) {
    intentFilter.data = [
      { scheme: "https", host, pathPrefix: "/" },
      { scheme: "https", host: wwwHost, pathPrefix: "/" },
      { scheme: "https", host: developHost, pathPrefix: "/" },
    ];
  }

  const plugins = next.expo.plugins ?? [];
  for (const entry of plugins) {
    if (Array.isArray(entry) && entry[0] === "@sentry/react-native/expo") {
      entry[1] = {
        ...entry[1],
        organization: sentryProject,
        project: sentryProject,
      };
    }
    if (Array.isArray(entry) && entry[0] === "expo-image-picker") {
      const opts = entry[1] ?? {};
      if (typeof opts.photosPermission === "string") {
        opts.photosPermission = opts.photosPermission.replace(
          TEMPLATE.displayName,
          name,
        );
      }
      entry[1] = opts;
    }
  }

  return next;
}

/** @param {object} pkg */
function patchPackageJson(pkg, config) {
  const { slug } = config;
  const next = structuredClone(pkg);
  next.name = slug;
  if (config.resetVersion) {
    next.version = "1.0.0";
  }
  if (typeof next.scripts?.["bundle:ios"] === "string") {
    next.scripts["bundle:ios"] = next.scripts["bundle:ios"].replace(
      TEMPLATE.iosExportDir,
      `/tmp/${slug}-ios-export`,
    );
  }
  return next;
}

/** @param {object} assetlinks */
function patchAssetLinks(assetlinks, bundle) {
  const next = structuredClone(assetlinks);
  if (next[0]?.target) {
    next[0].target.package_name = bundle;
  }
  return next;
}

/** Allowlisted relative paths (from repo root) for sentinel text replace. */
const TEXT_REPLACE_FILES = [
  "src/constants/app.ts",
  "src/contexts/AuthContext.tsx",
  "src/app/+native-intent.tsx",
  "src/app/_layout.tsx",
  "src/app/+html.tsx",
  "scripts/inject-og-html.js",
];

const EN_TS_PATH = "src/lib/locales/en.ts";

/**
 * Build normalized bootstrap config from CLI args.
 * @param {{ name: string; slug: string; bundle: string; url: string; sentryProject?: string; resetVersion?: boolean }} raw
 */
function normalizeBootstrapConfig(raw) {
  const name = raw.name?.trim();
  const slug = raw.slug?.trim();
  const bundle = raw.bundle?.trim();
  const url = validatePublicUrl(raw.url?.trim());
  const sentryProject = (raw.sentryProject?.trim() || slug)?.trim();

  if (!name) throw new Error("bootstrap-app: --name is required");
  if (!slug) throw new Error("bootstrap-app: --slug is required");
  if (!bundle) throw new Error("bootstrap-app: --bundle is required");

  validateSlug(slug);
  validateBundle(bundle);

  const scheme = deriveScheme(slug);
  validateScheme(scheme);

  return {
    name,
    slug,
    bundle,
    url,
    scheme,
    sentryProject,
    iosProjectName: deriveIosProjectName(name),
    resetVersion: raw.resetVersion !== false,
  };
}

module.exports = {
  TEMPLATE,
  deriveScheme,
  deriveIosProjectName,
  deriveHosts,
  validateSlug,
  validateBundle,
  validatePublicUrl,
  validateScheme,
  isTemplateIdentity,
  buildReplacementMap,
  applyReplacements,
  patchEnTs,
  buildMarketingDescription,
  buildHtmlDescription,
  patchAppJson,
  patchPackageJson,
  patchAssetLinks,
  TEXT_REPLACE_FILES,
  EN_TS_PATH,
  normalizeBootstrapConfig,
};
