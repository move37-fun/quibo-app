#!/usr/bin/env node
/**
 * Bootstrap a forked app-starter template: rename slug, bundle, domains, and minimal branding.
 *
 * Usage:
 *   npm run bootstrap:app -- --name "Acme Tasks" --slug acme-tasks --bundle com.acme.tasks --url https://acmetasks.com
 *   npm run bootstrap:app -- --dry-run ...
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import {
  EN_TS_PATH,
  TEXT_REPLACE_FILES,
  applyReplacements,
  buildHtmlDescription,
  buildMarketingDescription,
  buildReplacementMap,
  isTemplateIdentity,
  normalizeBootstrapConfig,
  patchAppJson,
  patchAssetLinks,
  patchEnTs,
  patchPackageJson,
} from "./bootstrap-app.helpers.cjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const APP_JSON = path.join(ROOT, "app.json");
const PACKAGE_JSON = path.join(ROOT, "package.json");
const ASSETLINKS_JSON = path.join(ROOT, "public", ".well-known", "assetlinks.json");

function usage() {
  console.log(`bootstrap-app — rename template identity after forking app-starter

Usage:
  node scripts/bootstrap-app.mjs [options]

Required (flags or interactive prompts):
  --name <display name>     App display name (expo.name)
  --slug <slug>             Expo/npm slug (kebab-case)
  --bundle <bundle id>      iOS bundle + Android package (e.g. com.company.app)
  --url <https url>         Public site URL (canonical, https only)

Optional:
  --sentry-project <slug>   Sentry org/project plugin ids (default: --slug)
  --no-reset-version        Keep current expo.version / package.json version
  --dry-run                 Print planned changes without writing files
  --force                   Run even if expo.slug is no longer app-starter
  --yes                     Skip confirmation prompt
  --help                    Show this help

Example:
  npm run bootstrap:app -- \\
    --name "Acme Tasks" \\
    --slug acme-tasks \\
    --bundle com.acme.tasks \\
    --url https://acmetasks.com
`);
}

function parseArgs(argv) {
  const args = {
    dryRun: false,
    force: false,
    yes: false,
    resetVersion: true,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
      continue;
    }
    if (arg === "--dry-run") {
      args.dryRun = true;
      continue;
    }
    if (arg === "--force") {
      args.force = true;
      continue;
    }
    if (arg === "--yes" || arg === "-y") {
      args.yes = true;
      continue;
    }
    if (arg === "--no-reset-version") {
      args.resetVersion = false;
      continue;
    }
    if (arg === "--name") {
      args.name = argv[++i];
      continue;
    }
    if (arg === "--slug") {
      args.slug = argv[++i];
      continue;
    }
    if (arg === "--bundle") {
      args.bundle = argv[++i];
      continue;
    }
    if (arg === "--url") {
      args.url = argv[++i];
      continue;
    }
    if (arg === "--sentry-project") {
      args.sentryProject = argv[++i];
      continue;
    }
    throw new Error(`bootstrap-app: unknown argument "${arg}" (use --help)`);
  }

  return args;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

async function promptLine(question) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const answer = await new Promise((resolve) => {
    rl.question(question, resolve);
  });
  rl.close();
  return answer.trim();
}

async function fillMissingArgs(args) {
  const next = { ...args };
  if (!next.name) {
    next.name = await promptLine("Display name (expo.name): ");
  }
  if (!next.slug) {
    next.slug = await promptLine("Slug (kebab-case, npm/expo): ");
  }
  if (!next.bundle) {
    next.bundle = await promptLine("Bundle ID (e.g. com.company.app): ");
  }
  if (!next.url) {
    next.url = await promptLine("Public URL (https://...): ");
  }
  return next;
}

async function confirmProceed(config, dryRun) {
  console.log("\nbootstrap-app: planned identity");
  console.log(`  Display name:    ${config.name}`);
  console.log(`  Slug:            ${config.slug}`);
  console.log(`  Scheme:          ${config.scheme}`);
  console.log(`  Bundle ID:       ${config.bundle}`);
  console.log(`  Public URL:      ${config.url}`);
  console.log(`  iOS folder:      ${config.iosProjectName}`);
  console.log(`  Sentry project:  ${config.sentryProject}`);
  console.log(`  Reset version:   ${config.resetVersion ? "1.0.0" : "unchanged"}`);
  if (dryRun) {
    console.log("\n(dry-run — no files will be modified)\n");
    return true;
  }
  const answer = await promptLine("\nProceed? [y/N] ");
  return /^y(es)?$/i.test(answer);
}

/**
 * Patch marketing copy that uses a fixed suffix after the display name.
 */
function patchMarketingFiles(content, displayName) {
  const marketing = buildMarketingDescription(displayName);
  const htmlDesc = buildHtmlDescription(displayName);
  let out = content;
  out = out.replace(
    /App Starter — Expo, React Native, TypeScript, Supabase, and Material Design 3\./g,
    marketing,
  );
  out = out.replace(
    /App Starter is a cross-platform Expo template with auth, settings, i18n, and Material Design 3 components\./g,
    htmlDesc,
  );
  return out;
}

function collectPlannedChanges(config) {
  const pairs = buildReplacementMap(config);
  const changes = [];

  const appJson = readJson(APP_JSON);
  const pkg = readJson(PACKAGE_JSON);
  const assetlinks = readJson(ASSETLINKS_JSON);

  changes.push({
    path: "app.json",
    before: JSON.stringify(appJson, null, 2),
    after: JSON.stringify(patchAppJson(appJson, config), null, 2),
  });
  changes.push({
    path: "package.json",
    before: JSON.stringify(pkg, null, 2),
    after: JSON.stringify(patchPackageJson(pkg, config), null, 2),
  });
  changes.push({
    path: "public/.well-known/assetlinks.json",
    before: JSON.stringify(assetlinks, null, 2),
    after: JSON.stringify(patchAssetLinks(assetlinks, config.bundle), null, 2),
  });

  for (const rel of TEXT_REPLACE_FILES) {
    const filePath = path.join(ROOT, rel);
    const before = fs.readFileSync(filePath, "utf8");
    let after = applyReplacements(before, pairs);
    after = patchMarketingFiles(after, config.name);
    if (before !== after) {
      changes.push({ path: rel, before, after });
    }
  }

  const enPath = path.join(ROOT, EN_TS_PATH);
  const enBefore = fs.readFileSync(enPath, "utf8");
  const enAfter = patchEnTs(enBefore, config.name);
  if (enBefore !== enAfter) {
    changes.push({ path: EN_TS_PATH, before: enBefore, after: enAfter });
  }

  return changes;
}

function applyChanges(changes) {
  for (const change of changes) {
    const filePath = path.join(ROOT, change.path);
    if (change.path.endsWith(".json")) {
      writeJson(filePath, JSON.parse(change.after));
    } else {
      fs.writeFileSync(filePath, change.after, "utf8");
    }
    console.log(`bootstrap-app: updated ${change.path}`);
  }
}

function printPostBootstrapChecklist(config) {
  console.log(`
bootstrap-app: next steps (manual)
  1. Run eas init and set extra.eas.projectId in app.json
  2. Copy .env.example → .env; set Supabase keys and EXPO_PUBLIC_APP_URL=${config.url}
  3. Replace icons (assets/icons/) and public/og.png
  4. Fill public/.well-known/assetlinks.json sha256_cert_fingerprints
  5. Supabase Auth redirect URLs:
       ${config.scheme}://auth/verify-email
       ${config.scheme}://auth/verify-email?context=confirm
       ${config.scheme}://reset-password
       ${config.url}/verify-email
       ${config.url}/reset-password
  6. Update common.appName / legal copy in other locale files (en.ts was updated)
  7. npx expo prebuild --clean if ios/ or android/ exist (iOS folder: ${config.iosProjectName})
  8. npm run ci:local
`);
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }

  if (args.help) {
    usage();
    process.exit(0);
  }

  try {
    args = await fillMissingArgs(args);
    const config = normalizeBootstrapConfig(args);

    const appJson = readJson(APP_JSON);
    if (!isTemplateIdentity(appJson) && !args.force) {
      console.error(
        `bootstrap-app: expo.slug is "${appJson?.expo?.slug ?? "(missing)"}", not template "${"app-starter"}". Use --force to continue.`,
      );
      process.exit(1);
    }

    if (!args.yes) {
      const ok = await confirmProceed(config, args.dryRun);
      if (!ok) {
        console.log("bootstrap-app: cancelled");
        process.exit(0);
      }
    }

    const changes = collectPlannedChanges(config);
    const modified = changes.filter((c) => c.before !== c.after);

    if (modified.length === 0) {
      console.log("bootstrap-app: no changes needed (already up to date)");
      process.exit(0);
    }

    console.log(`\nbootstrap-app: ${modified.length} file(s) to update:`);
    for (const change of modified) {
      console.log(`  - ${change.path}`);
    }

    if (args.dryRun) {
      console.log("\nbootstrap-app: dry-run complete");
      process.exit(0);
    }

    applyChanges(modified);
    console.log("\nbootstrap-app: done");
    printPostBootstrapChecklist(config);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

main();
