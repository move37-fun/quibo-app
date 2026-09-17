import { describe, expect, it } from "vitest";
import {
  type ParsedFileRecord,
  summarizeFiles,
} from "@/lib/statement-parse/file-status";
import type { Reconciled, ReconOutcome } from "@/lib/statement-parse/types";

/** A toy statement type, so this test is about the summariser and nothing else. */
interface Toy {
  good: boolean;
}

/** Reconciles when `good`. The brand's symbol is private to lib/statement-parse, so the
 * double cast is the only way to mint one from a test — confined to this helper. */
const reconcile = (s: Toy): ReconOutcome<Toy, string> =>
  s.good
    ? {
        status: "reconciled",
        statement: s as unknown as Reconciled<Toy>,
        issues: [],
      }
    : {
        status: "unreconciled",
        statement: s,
        issues: [
          { code: "toy_bad", detail: "not good", discrepancyPence: null },
        ],
      };

function row(over: Partial<ParsedFileRecord<Toy>>): ParsedFileRecord<Toy> {
  return {
    filePath: "a.pdf",
    reconCode: null,
    detail: null,
    parsed: null,
    parsedAt: "2026-09-01T00:00:00Z",
    ...over,
  };
}

describe("summarizeFiles", () => {
  it("reports a null path as no_file WITHOUT shifting later indexes", () => {
    // Dropping a pathless file would pair a file's index with a different file's path,
    // which in the parse route means transmitting the WRONG document.
    const out = summarizeFiles(
      [null, "a.pdf"],
      [row({ parsed: { good: true } })],
      reconcile,
    );
    expect(out[0]).toEqual({ kind: "no_file" });
    expect(out[1]?.kind).toBe("reconciled");
  });

  it("reports a path with no rows as unparsed", () => {
    expect(summarizeFiles(["a.pdf"], [], reconcile)).toEqual([
      { kind: "unparsed" },
    ]);
  });

  it("re-derives reconciliation rather than trusting a stored outcome", () => {
    // The row claims nothing; `parsed` is what decides.
    const out = summarizeFiles(
      ["a.pdf"],
      [row({ parsed: { good: false } })],
      reconcile,
    );
    expect(out[0]).toEqual({
      kind: "failed",
      reconCode: "toy_bad",
      detail: "not good",
    });
  });

  it("reports an attempt that transcribed nothing using the stored row", () => {
    const out = summarizeFiles(
      ["a.pdf"],
      [row({ parsed: null, reconCode: "transport_failed", detail: "timeout" })],
      reconcile,
    );
    expect(out[0]).toEqual({
      kind: "failed",
      reconCode: "transport_failed",
      detail: "timeout",
    });
  });

  it("prefers the NEWEST transcription regardless of the input order", () => {
    const out = summarizeFiles(
      ["a.pdf"],
      [
        row({ parsedAt: "2026-09-02T00:00:00Z", parsed: { good: true } }),
        row({ parsedAt: "2026-09-01T00:00:00Z", parsed: { good: false } }),
      ],
      reconcile,
    );
    expect(out[0]?.kind).toBe("reconciled");
  });

  it("does not let a later transcription-free failure erase an earlier good parse", () => {
    // The two maps exist for this: a single map would leave the file counting as
    // neither reconciled nor unparsed, and it would silently vanish.
    const out = summarizeFiles(
      ["a.pdf"],
      [
        row({ parsedAt: "2026-09-01T00:00:00Z", parsed: { good: true } }),
        row({ parsedAt: "2026-09-02T00:00:00Z", parsed: null, reconCode: "x" }),
      ],
      reconcile,
    );
    expect(out[0]?.kind).toBe("reconciled");
  });

  it("lets a later customer hold override an earlier good parse", () => {
    const out = summarizeFiles(
      ["a.pdf"],
      [
        row({ parsedAt: "2026-09-01T00:00:00Z", parsed: { good: true } }),
        row({ parsedAt: "2026-09-02T00:00:00Z", held: true }),
      ],
      reconcile,
    );
    expect(out).toEqual([{ kind: "held" }]);
  });
});
