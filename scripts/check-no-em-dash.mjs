#!/usr/bin/env node
/**
 * Fails when an em dash (U+2014) appears in copy a human can read on screen.
 *
 * Why a guard and not just a convention: the em dash is the default connector
 * an LLM reaches for, and this repo's copy is written largely by agents. A
 * written rule in CLAUDE.md rots the moment a session skims past it; a failing
 * CI step cannot. Same reasoning as the protect-branch hook.
 *
 * SCOPE — deliberately narrow, matching the 11 Sep 2026 decision:
 *   - Only non-test sources under SCAN_ROOTS, and only OUTSIDE comments. The
 *     repo's comments lean on em dashes to set off trap warnings, and nobody
 *     reads them on screen, so rewriting ~5,000 of them buys nothing.
 *   - Test files are skipped entirely. A `describe("X — Y")` title is not copy,
 *     and inside a test file there is no reliable way to tell a title from an
 *     assertion on real copy. Copy assertions stay correct because the suite
 *     fails if they drift from the component.
 *   - The EN dash (U+2013) is untouched: it is the correct mark for a date or
 *     number range ("6 April 2025 – 5 April 2026") and is not what was banned.
 *
 * Usage: npm run check:no-em-dash
 * Exit codes: 0 clean · 1 em dash found in copy · 2 could not check.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const EM_DASH = "—";

/** Source trees whose strings and JSX prose reach a human's screen. */
const SCAN_ROOTS = ["app", "components", "config", "emails", "lib"];

/** Files whose contents are never copy. */
function isSkippedFile(name) {
  if (!/\.(ts|tsx)$/.test(name)) return true;
  // `.test.` and `.spec.` covers the unit suites; `.d.ts` is generated types.
  return /\.(test|spec)\.tsx?$/.test(name) || name.endsWith(".d.ts");
}

/**
 * Blanks out comment bodies while preserving byte offsets, so the line and
 * column of a surviving em dash still point at the real source position.
 *
 * Handles `//` to end of line and `/* *\/` blocks, which also covers JSX's
 * `{/* *\/}` form. String literals that contain comment-like text are rare in
 * this repo's copy and would only ever cause a MISSED hit, never a false one.
 */
function blankComments(src) {
  const out = src.split("");
  let i = 0;
  while (i < src.length) {
    const two = src.slice(i, i + 2);
    if (two === "//") {
      while (i < src.length && src[i] !== "\n") {
        out[i] = " ";
        i += 1;
      }
      continue;
    }
    if (two === "/*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? src.length : end + 2;
      for (let j = i; j < stop; j += 1) {
        if (out[j] !== "\n") out[j] = " ";
      }
      i = stop;
      continue;
    }
    i += 1;
  }
  return out.join("");
}

function walk(dir, acc) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "node_modules" || entry.startsWith(".")) continue;
      walk(full, acc);
      continue;
    }
    if (isSkippedFile(entry)) continue;
    acc.push(full);
  }
  return acc;
}

function main() {
  const root = process.cwd();
  const files = [];
  for (const dirName of SCAN_ROOTS) {
    const dir = join(root, dirName);
    try {
      if (!statSync(dir).isDirectory()) continue;
    } catch {
      // A missing scan root means this is not the repo we think it is. Report
      // "could not check" rather than the false all-clear an empty scan gives.
      console.error(`check-no-em-dash: missing scan root ${dirName}/`);
      process.exit(2);
    }
    walk(dir, files);
  }

  const hits = [];
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    if (!src.includes(EM_DASH)) continue;
    const code = blankComments(src);
    if (!code.includes(EM_DASH)) continue;

    const rawLines = src.split("\n");
    code.split("\n").forEach((line, index) => {
      let col = line.indexOf(EM_DASH);
      while (col !== -1) {
        hits.push({
          file: relative(root, file).split(sep).join("/"),
          line: index + 1,
          col: col + 1,
          text: rawLines[index].trim(),
        });
        col = line.indexOf(EM_DASH, col + 1);
      }
    });
  }

  if (hits.length === 0) {
    console.log(
      `check-no-em-dash: clean (${files.length} files scanned across ${SCAN_ROOTS.join(", ")})`,
    );
    return;
  }

  console.error(
    `check-no-em-dash: ${hits.length} em dash${hits.length === 1 ? "" : "es"} in copy\n`,
  );
  for (const hit of hits) {
    console.error(`  ${hit.file}:${hit.line}:${hit.col}`);
    console.error(`    ${hit.text}`);
  }
  console.error(
    `\nEm dashes are not used in this app's copy. Replace each with what the` +
      `\nsentence actually needs: a colon, comma, semicolon, parentheses, or a` +
      `\nfull stop starting a new sentence. Do not blanket-swap for a hyphen.` +
      `\n\nThe en dash (–) is fine in a date or number range and is not checked.` +
      `\nComments and test files are out of scope; this only covers copy.`,
  );
  process.exit(1);
}

main();
