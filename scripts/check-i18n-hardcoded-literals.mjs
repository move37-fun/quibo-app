#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";

const repoRoot = process.cwd();
const srcRoot = path.join(repoRoot, "src");
const allowlistPath = path.join(
  repoRoot,
  "scripts",
  "i18n-literal-allowlist.json",
);

const allowlist = JSON.parse(fs.readFileSync(allowlistPath, "utf8"));

const includeExtensions = new Set([".ts", ".tsx"]);
const excludedPathParts = [
  `${path.sep}__tests__${path.sep}`,
  `${path.sep}lib${path.sep}locales${path.sep}`,
];

const checks = [
  {
    name: "accessibility prop literal",
    regex:
      /\baccessibility(?:Label|Hint)\s*=\s*["'`]([^"'`\n][^"'`\n]*)["'`]/g,
  },
  {
    name: "dialog literal",
    regex:
      /\b(?:dialogTitle|dialogMessage|cancelText|okText|confirmText)\s*:\s*["'`]([^"'`\n][^"'`\n]*)["'`]/g,
  },
];

function walk(dirPath, output = []) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath, output);
      continue;
    }
    if (!includeExtensions.has(path.extname(entry.name))) continue;
    if (excludedPathParts.some((part) => fullPath.includes(part))) continue;
    output.push(fullPath);
  }
  return output;
}

function isAllowed(relativePath, line) {
  return allowlist.some(
    (item) =>
      item.file === relativePath &&
      item.includes.every((needle) => line.includes(needle)),
  );
}

const findings = [];
const files = walk(srcRoot);
for (const filePath of files) {
  const relativePath = path.relative(repoRoot, filePath);
  const lines = fs.readFileSync(filePath, "utf8").split("\n");
  lines.forEach((line, index) => {
    // Skip commented lines to reduce obvious false positives.
    const trimmed = line.trimStart();
    if (
      trimmed.startsWith("//") ||
      trimmed.startsWith("*") ||
      trimmed.startsWith("/*")
    )
      return;

    checks.forEach(({ name, regex }) => {
      regex.lastIndex = 0;
      if (!regex.test(line)) return;
      if (isAllowed(relativePath, line)) return;
      findings.push({
        file: relativePath,
        line: index + 1,
        kind: name,
        text: line.trim(),
      });
    });
  });
}

if (findings.length === 0) {
  console.log("i18n literal check passed: no unallowlisted user-facing literals.");
  process.exit(0);
}

console.error("Found potential hard-coded user-facing literals:");
for (const finding of findings) {
  console.error(
    `- ${finding.file}:${finding.line} [${finding.kind}] ${finding.text}`,
  );
}
console.error(
  "\nMove strings to locales or add a reviewed allowlist entry in scripts/i18n-literal-allowlist.json.",
);
process.exit(1);
