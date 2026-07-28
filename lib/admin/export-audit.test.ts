import { describe, expect, it } from "vitest";
import { parseExportLogRequest } from "./export-audit";

/** A well-formed body, matching what DataTableClient posts. */
function body(overrides: Record<string, unknown> = {}) {
  return {
    table: "leads",
    rowCount: 42,
    columns: ["created_at", "name", "email"],
    filtered: true,
    ...overrides,
  };
}

describe("parseExportLogRequest", () => {
  it("accepts a well-formed body", () => {
    expect(parseExportLogRequest(body())).toEqual({
      table: "leads",
      rowCount: 42,
      columns: ["created_at", "name", "email"],
      filtered: true,
    });
  });

  it("rejects a body that isn't an object", () => {
    expect(parseExportLogRequest(null)).toBeNull();
    expect(parseExportLogRequest(undefined)).toBeNull();
    expect(parseExportLogRequest("leads")).toBeNull();
    expect(parseExportLogRequest([])).toBeNull();
  });

  it("rejects a table that isn't a known view", () => {
    // Otherwise an arbitrary string lands in the trail's subject_id.
    expect(parseExportLogRequest(body({ table: "'; drop --" }))).toBeNull();
    expect(parseExportLogRequest(body({ table: "profiles" }))).toBeNull();
    expect(parseExportLogRequest(body({ table: 7 }))).toBeNull();
  });

  it("accepts every table the admin UI can actually export", () => {
    for (const table of [
      "leads",
      "cis_documents",
      "bank_statement_uploads",
      "payments",
      "return_declarations",
      "contact_enquiries",
      "admin_audit_log",
    ]) {
      expect(parseExportLogRequest(body({ table, columns: [] }))?.table).toBe(
        table,
      );
    }
  });

  it("rejects a row count that isn't a non-negative whole number", () => {
    for (const rowCount of [-1, 1.5, Number.NaN, "42", null, undefined]) {
      expect(parseExportLogRequest(body({ rowCount }))).toBeNull();
    }
    expect(parseExportLogRequest(body({ rowCount: 0 }))?.rowCount).toBe(0);
  });

  it("drops column keys the view doesn't have", () => {
    const parsed = parseExportLogRequest(
      body({ columns: ["name", "utr_encrypted", "", 7, "email"] }),
    );
    // Filtering against the view's own keys bounds the array by construction,
    // so no client string reaches the jsonb metadata.
    expect(parsed?.columns).toEqual(["name", "email"]);
  });

  it("rejects columns that aren't an array", () => {
    expect(parseExportLogRequest(body({ columns: "name" }))).toBeNull();
  });

  it("requires filtered to be an actual boolean", () => {
    expect(parseExportLogRequest(body({ filtered: "yes" }))).toBeNull();
    expect(parseExportLogRequest(body({ filtered: undefined }))).toBeNull();
  });

  it("never carries a search term through, however it is labelled", () => {
    // The whole point: an admin searching "bob@example.com" must not copy a
    // customer's email into the audit metadata.
    const parsed = parseExportLogRequest(
      body({ search: "bob@example.com", query: "07700900000", q: "Bob" }),
    );
    expect(Object.keys(parsed ?? {}).sort()).toEqual([
      "columns",
      "filtered",
      "rowCount",
      "table",
    ]);
    expect(JSON.stringify(parsed)).not.toContain("bob@example.com");
  });
});
