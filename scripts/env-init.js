#!/usr/bin/env node
/**
 * Seeds gitignored branch env files from committed examples when missing.
 * Run once after clone: npm run env:init — then edit .env.development / .env.production
 * with real Supabase credentials and run npm run env:branch.
 * See docs/supabase-environments.md.
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const root = path.resolve(__dirname, "..");

const pairs = [
  [".env.development.example", ".env.development"],
  [".env.production.example", ".env.production"],
];

let created = 0;

for (const [exampleName, targetName] of pairs) {
  const examplePath = path.join(root, exampleName);
  const targetPath = path.join(root, targetName);

  if (!fs.existsSync(examplePath)) {
    console.error(`env-init: missing ${exampleName}; cannot create ${targetName}.`);
    process.exit(1);
  }

  if (fs.existsSync(targetPath)) {
    console.log(`env-init: ${targetName} already exists — skipped.`);
    continue;
  }

  fs.copyFileSync(examplePath, targetPath);
  console.log(`env-init: created ${targetName} from ${exampleName}.`);
  created++;
}

if (created > 0) {
  console.log("env-init: edit .env.development and .env.production with your Supabase credentials.");
}

try {
  execSync("node scripts/env-for-branch.js", { cwd: root, stdio: "inherit" });
} catch {
  process.exit(1);
}
