import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ANTHROPIC_NAME,
  requiresTransferSafeguard,
  SUBPROCESSORS,
} from "../config/subprocessors";

/**
 * Repo-hygiene guard over the sub-processor disclosure — not domain logic, which
 * is why it lives in test/ alongside migrations.test.ts rather than in config/.
 *
 * WHY THIS EXISTS: the moment lib/statement-parse/ gains a transport, Anthropic
 * becomes a processor of a customer's financial data, and app/privacy/page.tsx
 * becomes wrong. Nothing else would catch it — the parse library is already
 * fully tested, so wiring a route to it keeps `npm test` green while silently
 * making the published privacy policy a false statement. That failure is
 * invisible in review precisely because the diff that causes it looks like
 * ordinary feature work.
 *
 * `npm test` runs in ci.yml, in deploy.yml's verify job, and in /pre-pr — so
 * asserting here catches it at the earliest cheap point.
 */
const repoFile = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8");

const packageJson = repoFile("package.json");
const privacyPage = repoFile("app/privacy/page.tsx");

/**
 * Non-test TypeScript under app/ and lib/ — where a transport would have to
 * live (that's where routes get added and where lib/statement-parse/ itself
 * lives). KNOWN BLIND SPOT: this does not scan components/, scripts/, or a
 * Worker entry point — a transport written in one of those would escape this
 * gate. Documented here rather than fixed silently so the next reader knows
 * it's a known bound, not an oversight.
 */
function sourceFiles(): string[] {
  return ["app", "lib"].flatMap((root) => {
    const dir = fileURLToPath(new URL(`../${root}`, import.meta.url));
    return readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
      .map((name) => join(dir, name));
  });
}

/**
 * Does an Anthropic transport exist anywhere in the tree?
 *
 * Checks the dependency AND the source, because THE DEPENDENCY ALONE IS NOT
 * ENOUGH: a transport written with plain `fetch` against api.anthropic.com needs
 * no package at all, and that is a perfectly natural way to write it on Workers.
 * A package.json-only check would sail straight past the exact case this gate
 * exists to catch.
 *
 * Deliberately broad. A false positive costs one line in
 * config/subprocessors.ts; a false negative publishes a privacy policy that
 * omits a recipient of a customer's bank statements.
 */
function anthropicTransportExists(): boolean {
  if (/"@anthropic-ai\/[\w-]+"\s*:/.test(packageJson)) return true;

  return sourceFiles().some((file) => {
    const source = readFileSync(file, "utf8");
    return (
      source.includes("@anthropic-ai/") || source.includes("api.anthropic.com")
    );
  });
}

describe("sub-processor disclosure", () => {
  it("has entries to check", () => {
    // Without this, every assertion below passes on an empty list.
    expect(SUBPROCESSORS.length).toBeGreaterThan(0);
  });

  it("scans a non-trivial number of source files", () => {
    // If the /\.tsx?$/ filter or the ".test." exclusion ever over-matches (a
    // typo, a tooling change to how paths are reported), sourceFiles() could
    // silently go empty — then .some() below returns false unconditionally,
    // and anthropicTransportExists() concludes "no transport" no matter what
    // is actually in the tree. That passes the test below while protecting
    // nothing. Same discipline as SUBPROCESSORS' own non-empty guard above.
    expect(sourceFiles().length).toBeGreaterThan(50);
  });

  it("marks Anthropic active once a transport exists", () => {
    const anthropic = SUBPROCESSORS.find(
      (entry) => entry.name === ANTHROPIC_NAME,
    );
    expect(anthropic).toBeDefined();

    if (!anthropicTransportExists()) {
      // No transport yet: `planned` is the accurate state, and saying otherwise
      // would tell a customer their statements are sent somewhere they are not.
      expect(anthropic?.status).toBe("planned");
      return;
    }

    // A transport exists — the disclosure must have caught up. If this fails,
    // the fix is NOT to delete the assertion: set the entry to "active" and
    // check the privacy copy still reads correctly for a live recipient.
    expect(anthropic?.status).toBe("active");
  });

  it("renders the privacy page from the config, not a second hard-coded copy", () => {
    // A hand-kept list in JSX is how the page and this gate would drift apart.
    // The import alone isn't proof — a page could import just the `type` and
    // still hard-code JSX — so also require a call that actually renders a
    // status-filtered list.
    expect(privacyPage).toMatch(/from "@\/config\/subprocessors"/);
    expect(privacyPage).toContain('subprocessorsByStatus("planned")');
  });

  it("no longer carries the role-based sharing list it replaced", () => {
    // These three named a recipient by role, and two of them named recipients
    // that process nothing. Their return would mean the disclosure regressed.
    for (const stale of [
      "our hosting and database provider",
      "our payment processor",
      "our FCA-regulated Open Banking provider;",
    ]) {
      expect(privacyPage).not.toContain(stale);
    }
  });

  it("states a last-updated date that cannot drift on its own", () => {
    // A dynamically-rendered `new Date()` advances the policy's "last updated"
    // date with no policy change — and that date is the evidence of when this
    // disclosure was published. Assert the frozen literal's SHAPE positively
    // rather than merely forbidding one computed spelling: a negative regex
    // only blocks the exact phrase `new Date()`, so `today()` or
    // `new Date(Date.now()).toLocaleDateString(...)` would both pass this
    // check while reintroducing the same drift.
    expect(privacyPage).toMatch(/const LAST_UPDATED = "\d{1,2} \w+ \d{4}";/);
  });

  it("never lets a third-country entry render without a safeguard", () => {
    // SubprocessorItem only prints "Covered by ..." when transferMechanism is
    // non-null — a third-country entry with a null mechanism renders no
    // safeguard at all rather than erroring, so the Art. 13(1)(f) omission
    // would be silent on the page. config/subprocessors.ts documents the
    // invariant "non-null iff third-country"; assert it here too, next to the
    // UI code whose rendering depends on it, not only in config's own test.
    const silentlyUncovered = SUBPROCESSORS.filter(
      (entry) =>
        requiresTransferSafeguard(entry) && entry.transferMechanism === null,
    ).map((entry) => entry.name);

    expect(silentlyUncovered).toEqual([]);
  });
});
