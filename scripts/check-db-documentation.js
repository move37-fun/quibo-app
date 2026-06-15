#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

const migrationsDir = path.join(process.cwd(), "supabase", "migrations");
const ENFORCE_FROM_VERSION = 20260406100000;

function getMigrationFiles() {
  if (!fs.existsSync(migrationsDir)) return [];
  return fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .map((file) => path.join(migrationsDir, file))
    .sort();
}

function getVersionFromFileName(filePath) {
  const base = path.basename(filePath);
  const match = base.match(/^(\d{14})_/);
  if (!match) return null;
  return Number(match[1]);
}

function hasAny(text, regexes) {
  return regexes.some((regex) => regex.test(text));
}

function main() {
  const files = getMigrationFiles();
  const failures = [];

  for (const filePath of files) {
    const version = getVersionFromFileName(filePath);
    if (version === null || version < ENFORCE_FROM_VERSION) continue;

    const content = fs.readFileSync(filePath, "utf8");
    const fileName = path.basename(filePath);

    const createsOrAltersTables = hasAny(content, [
      /\bCREATE\s+TABLE\b/i,
      /\bALTER\s+TABLE\b/i,
    ]);
    const createsOrAltersViews = hasAny(content, [
      /\bCREATE\s+(?:OR\s+REPLACE\s+)?VIEW\b/i,
      /\bCREATE\s+MATERIALIZED\s+VIEW\b/i,
      /\bALTER\s+MATERIALIZED\s+VIEW\b/i,
    ]);
    const createsOrAltersFunctions = hasAny(content, [
      /\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b/i,
      /\bALTER\s+FUNCTION\b/i,
    ]);
    const createsOrAltersPolicies = hasAny(content, [
      /\bCREATE\s+POLICY\b/i,
      /\bALTER\s+POLICY\b/i,
    ]);

    const hasTableComment = /\bCOMMENT\s+ON\s+TABLE\b/i.test(content);
    const hasColumnComment = /\bCOMMENT\s+ON\s+COLUMN\b/i.test(content);
    const hasViewComment = hasAny(content, [
      /\bCOMMENT\s+ON\s+VIEW\b/i,
      /\bCOMMENT\s+ON\s+MATERIALIZED\s+VIEW\b/i,
    ]);
    const hasFunctionComment = /\bCOMMENT\s+ON\s+FUNCTION\b/i.test(content);
    const hasPolicyComment = /\bCOMMENT\s+ON\s+POLICY\b/i.test(content);

    const missing = [];
    if (createsOrAltersTables && !(hasTableComment || hasColumnComment))
      missing.push("COMMENT ON TABLE/COLUMN");
    if (createsOrAltersViews && !hasViewComment)
      missing.push("COMMENT ON VIEW/MATERIALIZED VIEW");
    if (createsOrAltersFunctions && !hasFunctionComment)
      missing.push("COMMENT ON FUNCTION");
    if (createsOrAltersPolicies && !hasPolicyComment)
      missing.push("COMMENT ON POLICY");

    // Block placeholder comments from being committed in new migrations.
    const hasPlaceholderComment = /\bCOMMENT\s+ON\b[\s\S]*?\bIS\s+'TODO:/i.test(
      content
    );

    if (missing.length > 0 || hasPlaceholderComment) {
      failures.push({
        fileName,
        missing,
        hasPlaceholderComment,
      });
    }
  }

  if (failures.length === 0) {
    console.log("DB documentation check passed.");
    return;
  }

  console.error("DB documentation check failed:\n");
  for (const failure of failures) {
    console.error(`- ${failure.fileName}`);
    if (failure.missing.length > 0)
      console.error(`  Missing: ${failure.missing.join(", ")}`);
    if (failure.hasPlaceholderComment)
      console.error("  Contains placeholder COMMENT ON ... IS 'TODO:...'");
  }
  console.error(
    "\nUpdate migrations to include required COMMENT ON statements and remove placeholder TODO comments."
  );
  process.exit(1);
}

main();
