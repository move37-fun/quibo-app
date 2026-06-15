#!/usr/bin/env node
/**
 * Migration hygiene check for supabase/migrations/.
 * Enforces Supabase official naming: YYYYMMDDHHmmss_description.sql (timestamp).
 * No duplicate timestamps; non-empty, basic SQL sanity.
 * No Supabase credentials required.
 */

const fs = require("fs");
const path = require("path");

const MIGRATIONS_DIR =
  process.env.MIGRATIONS_DIR ||
  path.join(__dirname, "..", "supabase", "migrations");

// Supabase official format: 14-digit timestamp, underscore, slug, .sql
const TIMESTAMP_REGEX = /^(\d{14})_([a-zA-Z0-9_]+)\.sql$/;

function getMigrationFiles(dir) {
  if (!fs.existsSync(dir)) {
    console.error(`Migrations directory not found: ${dir}`);
    process.exit(1);
  }
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
}

function checkNaming(files) {
  const invalid = [];
  for (const f of files) {
    if (!TIMESTAMP_REGEX.test(f)) {
      invalid.push(f);
    }
  }
  return invalid;
}

/** Ordering key: 14-digit timestamp (used for duplicate check). */
function getOrderingKey(filename) {
  const m = filename.match(TIMESTAMP_REGEX);
  return m ? m[1] : null;
}

function checkDuplicateNumbers(files) {
  const byKey = new Map();
  for (const f of files) {
    const key = getOrderingKey(f);
    if (key == null) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(f);
  }
  return [...byKey.entries()].filter(([, list]) => list.length > 1);
}

function checkSqlSanity(dir, files) {
  const issues = [];
  for (const f of files) {
    const filePath = path.join(dir, f);
    const content = fs.readFileSync(filePath, "utf8");
    if (content.trim().length === 0) {
      issues.push(`${f}: file is empty`);
      continue;
    }
    // Basic sanity: should look like SQL (contains at least one statement keyword)
    const hasStatement =
      /^\s*--|(\b(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|GRANT|REVOKE|SELECT)\b)/im.test(
        content,
      );
    if (!hasStatement) {
      issues.push(
        `${f}: no obvious SQL statement (CREATE/ALTER/DROP/INSERT/...)`,
      );
    }
  }
  return issues;
}

function main() {
  const files = getMigrationFiles(MIGRATIONS_DIR);
  if (files.length === 0) {
    console.log("No migration files found (ok if no migrations yet).");
    return;
  }

  let failed = false;

  const invalidNaming = checkNaming(files);
  if (invalidNaming.length > 0) {
    console.error(
      "Migration naming invalid (expected YYYYMMDDHHmmss_description.sql, e.g. 20260218100000_initial_schema.sql):",
    );
    invalidNaming.forEach((f) => console.error(`  ${f}`));
    failed = true;
  }

  const duplicates = checkDuplicateNumbers(files);
  if (duplicates.length > 0) {
    console.error(
      "Duplicate migration timestamps (each file must have a unique YYYYMMDDHHmmss prefix):",
    );
    duplicates.forEach(([key, list]) =>
      console.error(`  ${key}: ${list.join(", ")}`),
    );
    failed = true;
  }

  const sqlIssues = checkSqlSanity(MIGRATIONS_DIR, files);
  if (sqlIssues.length > 0) {
    console.error("SQL sanity check:");
    sqlIssues.forEach((msg) => console.error(`  ${msg}`));
    failed = true;
  }

  if (failed) process.exit(1);
  console.log(
    `Migration hygiene OK (${files.length} files in ${MIGRATIONS_DIR}).`,
  );
}

main();
