/**
 * The app migrated from Radix to Base UI. One import survived in components/ui/form.tsx
 * and held @radix-ui/react-slot in the dependency tree; this fails if either the import
 * or the dependency comes back. Base UI's `render` prop and `useRender` cover every case
 * Radix's asChild/Slot did, and mixing the two libraries' polymorphism conventions in one
 * codebase is how the wrong one gets reached for.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOTS = ["components", "lib", "app", "hooks"];
const SOURCE = /\.(ts|tsx)$/;

function sourceFiles(dir: string): string[] {
  let found: string[] = [];
  for (const entry of readdirSync(dir)) {
    // Skip dot-directories: .claude/worktrees holds throwaway checkouts of this
    // whole tree, and walking them would scan every file twice.
    if (entry.startsWith(".") || entry === "node_modules") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      found = found.concat(sourceFiles(path));
    } else if (SOURCE.test(entry)) {
      found.push(path);
    }
  }
  return found;
}

describe("no Radix", () => {
  it("has no @radix-ui import in the source tree", () => {
    const offenders = ROOTS.flatMap((root) => sourceFiles(root)).filter(
      (file) => readFileSync(file, "utf8").includes("@radix-ui"),
    );
    expect(offenders).toEqual([]);
  });

  it("has no @radix-ui entry in package.json", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const named = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ].filter((name) => name.startsWith("@radix-ui/"));
    expect(named).toEqual([]);
  });

  // Without this, emptying ROOTS would make the first assertion pass vacuously.
  it("actually scans a non-trivial number of files", () => {
    expect(ROOTS.flatMap((root) => sourceFiles(root)).length).toBeGreaterThan(
      200,
    );
  });
});
