#!/usr/bin/env node
/**
 * Bumps expo.version in app.json and keeps package.json `version` in sync.
 * Used by CI on merge to develop; can be run locally: node scripts/bump-app-version.mjs patch|minor|major
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

const APP_JSON = path.join(root, "app.json");
const PACKAGE_JSON = path.join(root, "package.json");

const LEVELS = new Set(["patch", "minor", "major"]);

/** @param {string} version @param {string} level */
function bumpSemver(version, level) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version).trim());
  if (!m) {
    throw new Error(`bump-app-version: expected semver x.y.z, got "${version}"`);
  }
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (level === "major") return `${major + 1}.0.0`;
  if (level === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

function main() {
  const level = process.argv[2];
  if (!LEVELS.has(level)) {
    console.error(`Usage: node scripts/bump-app-version.mjs <patch|minor|major>`);
    process.exit(1);
  }

  const appRaw = fs.readFileSync(APP_JSON, "utf8");
  const app = JSON.parse(appRaw);
  const current = app.expo?.version;
  if (typeof current !== "string") {
    throw new Error("bump-app-version: app.json missing expo.version");
  }

  const next = bumpSemver(current, level);
  app.expo.version = next;

  const pkgRaw = fs.readFileSync(PACKAGE_JSON, "utf8");
  const pkg = JSON.parse(pkgRaw);
  pkg.version = next;

  const appOut = `${JSON.stringify(app, null, 2)}\n`;
  const pkgOut = `${JSON.stringify(pkg, null, 2)}\n`;
  fs.writeFileSync(APP_JSON, appOut, "utf8");
  fs.writeFileSync(PACKAGE_JSON, pkgOut, "utf8");

  console.log(`bump-app-version: ${current} → ${next} (${level})`);
}

main();
