/**
 * The selection rules, tested without React.
 *
 * These used to live inside `useSelectedFiles` and were reachable only by rendering a
 * form. They were extracted so the multi-account statement form can apply the SAME
 * rules to each account it holds in one array: a hook cannot be called once per
 * account, and mirroring per-account hook state up into a parent would have been two
 * copies of one truth. The hook is now a thin wrapper over these, so the CIS forms and
 * the bank form cannot drift about what "already attached" or "too many" means.
 */

import { describe, expect, it } from "vitest";
import {
  addFiles,
  EMPTY_SELECTION,
  isAtLimit,
  removeFile,
  validateForSubmit,
} from "./selection";

/** A plausible statement file. `lastModified` is part of the dedupe identity. */
function pdf(name: string, { size = 1_000, at = 1 } = {}): File {
  return new File([new Uint8Array(size)], name, {
    type: "application/pdf",
    lastModified: at,
  });
}

describe("addFiles", () => {
  it("ADDS to the selection rather than replacing it", () => {
    const first = addFiles(EMPTY_SELECTION, [pdf("jan.pdf")], 12);
    const second = addFiles(first, [pdf("feb.pdf")], 12);

    expect(second.files.map((f) => f.name)).toEqual(["jan.pdf", "feb.pdf"]);
  });

  it("ignores a file that is already attached", () => {
    const first = addFiles(EMPTY_SELECTION, [pdf("jan.pdf")], 12);
    const again = addFiles(first, [pdf("jan.pdf")], 12);

    expect(again.files).toHaveLength(1);
  });

  // Two contractors genuinely both produce "statement.pdf". Deduping on the name alone
  // would drop a real document with nothing on screen to say so.
  it("keeps two same-named files that differ in size or timestamp", () => {
    const first = addFiles(EMPTY_SELECTION, [pdf("statement.pdf")], 12);
    const both = addFiles(first, [pdf("statement.pdf", { at: 2 })], 12);

    expect(both.files).toHaveLength(2);
  });

  it("reports a selection over the cap", () => {
    const many = Array.from({ length: 13 }, (_, i) =>
      pdf(`${i}.pdf`, { at: i }),
    );

    expect(addFiles(EMPTY_SELECTION, many, 12).error).toMatch(
      /no more than 12/,
    );
  });

  it("leaves an empty selection unflagged, since nothing is wrong yet", () => {
    expect(addFiles(EMPTY_SELECTION, [], 12)).toEqual(EMPTY_SELECTION);
  });

  it("accepts a FileList as well as an array", () => {
    // The dropzone hands over `input.files`, which is a FileList, not an array.
    const list = {
      length: 1,
      0: pdf("jan.pdf"),
      item: (i: number) => (i === 0 ? pdf("jan.pdf") : null),
      [Symbol.iterator]: function* () {
        yield pdf("jan.pdf");
      },
    } as unknown as FileList;

    expect(addFiles(EMPTY_SELECTION, list, 12).files).toHaveLength(1);
  });
});

describe("removeFile", () => {
  it("drops the file at the index and leaves the rest in order", () => {
    let sel = addFiles(
      EMPTY_SELECTION,
      [pdf("a.pdf"), pdf("b.pdf", { at: 2 })],
      12,
    );
    sel = addFiles(sel, [pdf("c.pdf", { at: 3 })], 12);

    expect(removeFile(sel, 1, 12).files.map((f) => f.name)).toEqual([
      "a.pdf",
      "c.pdf",
    ]);
  });

  it("clears the error when a removal brings the selection back under the cap", () => {
    const over = addFiles(
      EMPTY_SELECTION,
      Array.from({ length: 13 }, (_, i) => pdf(`${i}.pdf`, { at: i })),
      12,
    );
    expect(over.error).not.toBeNull();

    expect(removeFile(over, 0, 12).error).toBeNull();
  });
});

describe("validateForSubmit", () => {
  // The one place an EMPTY selection IS an error, so a form can refuse to send nothing.
  it("flags an empty selection, unlike adding", () => {
    expect(validateForSubmit(EMPTY_SELECTION, 12).error).toMatch(
      /attach at least one/,
    );
  });

  it("passes a good selection through untouched", () => {
    const sel = addFiles(EMPTY_SELECTION, [pdf("jan.pdf")], 12);

    expect(validateForSubmit(sel, 12).error).toBeNull();
  });
});

describe("isAtLimit", () => {
  it("is true at the cap, so the picker can be disabled and say why", () => {
    const full = addFiles(
      EMPTY_SELECTION,
      Array.from({ length: 12 }, (_, i) => pdf(`${i}.pdf`, { at: i })),
      12,
    );

    expect(isAtLimit(full, 12)).toBe(true);
    expect(isAtLimit(removeFile(full, 0, 12), 12)).toBe(false);
  });
});
