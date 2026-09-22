import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The four stepped-journey pages must agree on body width. They drifted to
 * three different values (xl, 2xl, 3xl) across separate PRs, which is exactly
 * the failure a source-level check catches and a render test does not: each
 * page looks fine alone.
 *
 * Asserts the BODY shell only. Heroes are NOT covered here — and they are no
 * longer a different width either: the standardisation put both on max-w-3xl,
 * so the filter below tells them apart STRUCTURALLY (`w-full` without
 * `text-center`) rather than by value. See the comment inside the test.
 */
/**
 * ⚠️ `/upload/[token]/bank` LEFT THIS LIST ON 22 SEP 2026 BECAUSE IT NO LONGER
 * HAS A BODY SHELL, not because its width stopped mattering. It is a pure
 * forwarder to the one Documents page now, so it renders no container at all and
 * the `shells.length > 0` assertion below would fail on an empty file rather than
 * on a drift. The Documents step's own shell lives in `components/upload/
 * CisStepBody.tsx`, which both remaining Documents routes mount, so there is one
 * container there rather than a per-page one for this check to compare.
 */
const PAGES = [
  "app/upload/[token]/review/page.tsx",
  "app/upload/[token]/questions/page.tsx",
  "app/upload/[token]/return/page.tsx",
];

describe("stepped journey body width", () => {
  it.each(PAGES)("%s uses max-w-3xl for its body shell", (page) => {
    const src = readFileSync(join(process.cwd(), page), "utf8");
    // The body shell is the mx-auto container that is NOT the hero. A
    // value-based filter (excluding literal "3xl") is vacuous here: it
    // yields zero matches on questions/page.tsx, whose body shell is ITSELF
    // 3xl with no separate hero to distinguish it from, and it still lets
    // the hero <h1>/<p> on the other three pages leak through as false
    // shells. Heroes in this flow are structurally distinct instead: every
    // hero container pairs `w-full` with `text-center`, and no body shell
    // ever does, so filtering on that combination isolates the real body
    // shell regardless of its current width value — including now that the
    // body shell and the hero share the same 3xl value on every page (see
    // the GroupLines floor: app/dashboard/questions/page.tsx's PAGE_SHELL).
    const shells = [...src.matchAll(/"([^"]*mx-auto[^"]*max-w-(\w+)[^"]*)"/g)]
      .filter((m) => m[1].includes("w-full") && !m[1].includes("text-center"))
      .map((m) => m[2]);
    expect(shells.length).toBeGreaterThan(0);
    for (const width of shells) {
      expect(width).toBe("3xl");
    }
  });
});
