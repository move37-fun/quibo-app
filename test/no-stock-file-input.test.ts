/**
 * Every upload door in the product uses components/upload/FileDropzone.tsx, and this
 * keeps it that way.
 *
 * Rich asked for a dropzone in place of the browser's file button on 8 Sep 2026, first
 * for the calculator's CIS step and then across the app. Four doors moved: the CIS step
 * (page 4), the bank and credit-card zones (page 5), and the identity-bearing tokenised
 * submission at /upload/[token].
 *
 * WHY A SOURCE SCAN AND NOT A RENDERING TEST. The failure this guards is a NEW upload
 * surface reaching for `<Input type="file">` — the obvious thing to write, still
 * exported, and still correct-looking. No rendering test can catch that, because the
 * offending surface is one nobody has written yet, so there is no component to render.
 * The cost of missing it is not cosmetic: a second implementation of "attach a file"
 * would be a second place for the MIME set, the size ceilings and the dedupe key to
 * drift from lib/uploads/files.ts, and drift there decides whether a customer's
 * document is accepted or silently dropped.
 *
 * FileDropzone itself is the one legitimate holder of a raw file input — it wraps a
 * real one on purpose (keyboard operability and the file-upload role come free with
 * it), which is exactly why it can be the single place that owns it.
 *
 * If a genuinely new kind of picker is ever needed, widen FileDropzone rather than
 * adding the exemption here — an allow-list that grows is how "one component owns
 * this" quietly stops being true.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOTS = ["components", "app"];

/** The only non-test file allowed to render a raw file input. */
const OWNER = join("components", "upload", "FileDropzone.tsx");

const FILE_INPUT = /type=["']file["']/;

function sourceFiles(dir: string): string[] {
  let found: string[] = [];
  for (const entry of readdirSync(dir)) {
    // Skip dot-directories: .claude/worktrees holds throwaway checkouts of this whole
    // tree, and walking them would scan every file twice (see vitest.config.ts).
    if (entry.startsWith(".") || entry === "node_modules") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      found = found.concat(sourceFiles(path));
      continue;
    }
    // Tests legitimately query for `input[type="file"]` to drive the picker — they are
    // asserting the dropzone's own markup, not creating a second door.
    if (entry.endsWith(".test.tsx") || entry.endsWith(".test.ts")) continue;
    if (entry.endsWith(".tsx")) found.push(path);
  }
  return found;
}

describe("no stock file input outside FileDropzone", () => {
  it("finds the dropzone itself, so the scan is not passing vacuously", () => {
    // Without this, deleting FileDropzone or renaming the attribute would make the
    // assertion below pass while proving nothing at all.
    expect(FILE_INPUT.test(readFileSync(OWNER, "utf8"))).toBe(true);
  });

  it("leaves every other component and route free of one", () => {
    const offenders = ROOTS.flatMap(sourceFiles)
      .filter((file) => file !== OWNER)
      .filter((file) => FILE_INPUT.test(readFileSync(file, "utf8")));

    expect(offenders).toEqual([]);
  });
});
