/**
 * Proves the failure corpus is broken in the WAY IT INTENDS to be broken.
 *
 * The other two verify suites can run the real reconcile functions over an expected
 * parse. This one cannot: these fixtures are PDFs whose failure only appears after a live
 * model call, so there is no hermetic expected value to check. What IS checkable without
 * the model is every byte-level invariant the corpus depends on — and those are exactly
 * the ones a formatter or a refactor can silently destroy:
 *
 *   · the 15,728,640 / 15,728,641 pair must stay byte-exact, or the `>` boundary case
 *     inverts and a passing test starts failing for the wrong reason
 *   · the padded PDFs must stay READABLE — `%%EOF` inside the last 1024 bytes with one
 *     well-formed terminal `startxref`. Bury it under 15MB of filler and the fixture
 *     tests a parser's leniency instead of the size limit
 *   · wrong-type.docx and renamed-docx-as.pdf must have IDENTICAL bytes and DIFFERENT
 *     extensions — that pair is the whole proof that the door reads `file.type` and never
 *     sniffs content
 *
 * SKIPPED unless INTAKE_FIXTURES_DIR is set, because the corpus is ~130MB and is
 * deliberately not committed. Generate it first:
 *
 *   node scripts/gen-intake-fixtures.mjs /tmp/quibo-fail
 *   INTAKE_FIXTURES_DIR=/tmp/quibo-fail npx vitest run scripts/gen-intake-fixtures.verify.test.ts
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = process.env.INTAKE_FIXTURES_DIR;

/** The per-file ceiling: MAX_STATEMENT_FILE_MB (15) × 1024 × 1024. */
const MAX_FILE_BYTES = 15 * 1024 * 1024;

const suite = DIR ? describe : describe.skip;

suite("intake failure corpus", () => {
  const path = (...parts: string[]) => join(DIR as string, ...parts);
  const bytes = (...parts: string[]) => readFileSync(path(...parts));

  describe("the size boundary pair", () => {
    it("is byte-exact on both sides of `>`", () => {
      expect(statSync(path("size-exact-15728640.pdf")).size).toBe(
        MAX_FILE_BYTES,
      );
      expect(statSync(path("size-over-by-1.pdf")).size).toBe(
        MAX_FILE_BYTES + 1,
      );
    });

    it.each(["size-exact-15728640.pdf", "size-over-by-1.pdf"])(
      "%s is still a readable PDF after padding",
      (name) => {
        const buf = bytes(name);
        expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");

        // The spec has a reader find %%EOF in the final 1024 bytes. Padding that pushes
        // it out of reach makes the fixture untestable for the reason it exists.
        const tail = buf.subarray(-1024).toString("latin1");
        expect(tail).toContain("%%EOF");

        const whole = buf.toString("latin1");
        expect(whole.match(/startxref/g)).toHaveLength(1);
        expect(whole.match(/%%EOF/g)).toHaveLength(1);

        // The terminal trailer must name an offset that really holds a cross-reference
        // table, or the padding has shifted the body.
        const match = whole.match(/startxref\s+(\d+)\s*%%EOF\s*$/);
        expect(match).not.toBeNull();
        const offset = Number(match?.[1]);
        expect(whole.slice(offset, offset + 4)).toBe("xref");
      },
    );
  });

  describe("the MIME-versus-extension pair", () => {
    it("is the same bytes under two different extensions", () => {
      // THE POINT: identical content, and only the extension differs. The .docx is
      // refused and the .pdf is accepted, which is only possible because the door reads
      // `file.type` (derived from the name) and never sniffs the content.
      expect(
        bytes("renamed-docx-as.pdf").equals(bytes("wrong-type.docx")),
      ).toBe(true);
    });

    it("carries ZIP magic bytes, so it is genuinely not a PDF", () => {
      expect([...bytes("wrong-type.docx").subarray(0, 4)]).toEqual([
        0x50, 0x4b, 0x03, 0x04,
      ]);
    });

    it("has a truly empty zero-byte file", () => {
      // 0 is not `>` the limit and empty is never checked, so this must stay empty for
      // the door to accept it.
      expect(statSync(path("zero-byte.pdf")).size).toBe(0);
    });
  });

  describe("the count and total caps", () => {
    it("overshoots the bank cap by exactly one", () => {
      expect(readdirSync(path("count-13-bank"))).toHaveLength(13);
    });

    it("overshoots the CIS cap by exactly one", () => {
      expect(readdirSync(path("count-25-cis"))).toHaveLength(25);
    });

    it("exceeds the 90MB aggregate while every file stays individually legal", () => {
      // Both halves matter: if any single file were over 15MB the per-file rule would
      // fire first and the aggregate rule would never be reached.
      const files = readdirSync(path("total-over-90mb"));
      const sizes = files.map((f) => statSync(path("total-over-90mb", f)).size);
      for (const size of sizes)
        expect(size).toBeLessThanOrEqual(MAX_FILE_BYTES);
      const total = sizes.reduce((a, b) => a + b, 0);
      expect(total).toBeGreaterThan(90 * 1024 * 1024);
    });
  });

  describe("the chain sets", () => {
    it("emits a gap set, an overlap set and a wrong-year set", () => {
      for (const dir of ["gap-set", "overlap-set", "wrong-year-set"]) {
        expect(readdirSync(path(dir))).toHaveLength(3);
      }
    });

    it("dates the wrong-year set outside 2025/26", () => {
      // The filenames carry the period start. If this set ever drifted into the
      // supported year it would silently stop demonstrating the missing coverage check.
      for (const name of readdirSync(path("wrong-year-set"))) {
        expect(name).toMatch(/-202[34]-/);
      }
    });
  });

  describe("the manifest", () => {
    // Read LAZILY, inside each test. A `describe` body still runs during collection even
    // under `describe.skip`, so a top-level readFileSync here crashes the whole file on
    // any machine without the corpus — and a crashed suite prints as "PASS (0) FAIL (0)",
    // which reads as success. That is how this very test first "passed".
    const manifest = () =>
      JSON.parse(readFileSync(path("manifest.json"), "utf8"));

    it("gives every fixture a door and an expected outcome", () => {
      expect(manifest().fixtures.length).toBeGreaterThanOrEqual(20);
      for (const entry of manifest().fixtures) {
        expect(entry.file).toBeTruthy();
        expect(entry.door).toBeTruthy();
        expect(entry.expected).toBeTruthy();
      }
    });

    it("records the two cases the pipeline has no code path for as OBSERVE, not as assertions", () => {
      const byFile = new Map<string, string>(
        manifest().fixtures.map((f: { file: string; expected: string }) => [
          f.file,
          f.expected,
        ]),
      );
      expect(byFile.get("password-protected.pdf")).toContain("OBSERVE");
      // Photos and image-only PDFs are DESIGNED IN, so this one must not be labelled a
      // failure — mislabelling it would have a tester raise a bug against working code.
      expect(byFile.get("scanned-image-only.pdf")).toContain("WORK");
    });

    it("states the size ceiling it was generated against", () => {
      expect(manifest().maxFileBytes).toBe(MAX_FILE_BYTES);
    });
  });
});
