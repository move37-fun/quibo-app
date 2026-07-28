import { describe, expect, it } from "vitest";
import { parseCsv, parseCsvRecords } from "./parse";

describe("parseCsv", () => {
  it("reads a simple grid", () => {
    expect(parseCsv("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("keeps empty cells", () => {
    expect(parseCsv("a,,c")).toEqual([["a", "", "c"]]);
  });

  it("handles a quoted field containing a comma", () => {
    expect(parseCsv('a,"one, two",c')).toEqual([["a", "one, two", "c"]]);
  });

  it("unescapes doubled quotes inside a quoted field", () => {
    expect(parseCsv('a,"he said ""hi""",c')).toEqual([
      ["a", 'he said "hi"', "c"],
    ]);
  });

  // The reason this module exists: reply bodies in the lead export span lines, and a
  // line-oriented split would shear the row and shift every later column.
  it("handles a newline inside a quoted field", () => {
    expect(parseCsv('a,"line one\nline two",c\nx,y,z')).toEqual([
      ["a", "line one\nline two", "c"],
      ["x", "y", "z"],
    ]);
  });

  it("accepts CRLF line endings", () => {
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("does not emit a phantom row for a trailing newline", () => {
    expect(parseCsv("a,b\n1,2\n")).toHaveLength(2);
  });

  it("strips a UTF-8 BOM so the first header name is usable", () => {
    expect(parseCsv("﻿id,name\nl:1,A")[0][0]).toBe("id");
  });

  it("returns nothing for empty input", () => {
    expect(parseCsv("")).toEqual([]);
  });
});

describe("parseCsvRecords", () => {
  it("keys data rows by the header", () => {
    expect(parseCsvRecords("id,name\nl:1,A Subbie")).toEqual([
      { id: "l:1", name: "A Subbie" },
    ]);
  });

  it("pads short rows with empty strings", () => {
    expect(parseCsvRecords("id,name,extra\nl:1,A")).toEqual([
      { id: "l:1", name: "A", extra: "" },
    ]);
  });

  it("returns an empty list when there are no data rows", () => {
    expect(parseCsvRecords("id,name")).toEqual([]);
    expect(parseCsvRecords("")).toEqual([]);
  });
});
