#!/usr/bin/env node
/**
 * Copies the branch-specific env file to .env so the app uses the correct
 * Supabase project (test for develop, live for main). Run after switching
 * branches or before starting the app. See docs/supabase-environments.md.
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const envPath = path.join(root, ".env");

function getCurrentBranch() {
  try {
    return execSync("git branch --show-current", { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

const branch = getCurrentBranch();
if (!branch) {
  console.warn("env-for-branch: could not detect git branch; leaving .env unchanged.");
  process.exit(0);
}

const isDevelop = branch === "develop";
const isMain = branch === "main";

const sourceName = isDevelop ? ".env.development" : isMain ? ".env.production" : null;
const sourcePath = sourceName ? path.join(root, sourceName) : null;

if (!sourcePath || !fs.existsSync(sourcePath)) {
  if (isDevelop || isMain) {
    console.warn(
      `env-for-branch: on branch "${branch}" but ${sourceName} not found. Create it with the correct Supabase URL and anon key. See docs/supabase-environments.md.`
    );
  }
  process.exit(0);
}

fs.copyFileSync(sourcePath, envPath);
console.log(`env-for-branch: copied ${sourceName} → .env (branch: ${branch})`);
