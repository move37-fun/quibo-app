import { describe, expect, it } from "vitest";
import { csvCell, csvFilename, toCsv } from "./csv";

describe("csvCell", () => {
  it("uses the shared trade labels in exports and preserves custom descriptions", () => {
    expect(csvCell("trade", "brickie")).toBe("Bricklayer");
    expect(csvCell("trade", "Stone mason")).toBe("Stone mason");
  });
  it("renders blanks for nullish/empty rather than the on-screen em dash", () => {
    expect(csvCell("text", null)).toBe("");
    expect(csvCell("text", undefined)).toBe("");
    expect(csvCell("text", "")).toBe("");
  });

  it("keeps ids whole instead of truncating them like the table does", () => {
    const uuid = "6f1b6f2e-6f2e-4c8a-9b1f-2a3c4d5e6f70";
    expect(csvCell("id", uuid)).toBe(uuid);
    expect(csvCell("lead-ref", uuid)).toBe(uuid);
    expect(csvCell("token", uuid)).toBe(uuid);
  });

  it("formats dates sortably in London time", () => {
    expect(csvCell("date", "2026-01-15")).toBe("2026-01-15");
    // 13:18 UTC in July is 14:18 BST — proves the timezone is pinned, not local.
    expect(csvCell("datetime", "2026-07-27T13:18:37Z")).toBe(
      "2026-07-27 14:18",
    );
  });

  it("leaves an unparseable date as-is", () => {
    expect(csvCell("datetime", "not a date")).toBe("not a date");
  });

  it("writes money as a bare decimal so spreadsheets read it as a number", () => {
    expect(csvCell("money-pence", 4999)).toBe("49.99");
    expect(csvCell("money-pence", -500)).toBe("-5.00");
  });

  it("writes booleans and statuses as their on-screen labels", () => {
    expect(csvCell("bool", true)).toBe("Yes");
    expect(csvCell("bool", false)).toBe("No");
    expect(csvCell("status", "ready_to_file")).toBe("Ready To File");
  });
});

describe("toCsv", () => {
  const columns = [
    { key: "name", label: "Name" },
    { key: "email", label: "Email" },
  ];

  it("writes a header row of labels, CRLF-terminated per RFC 4180", () => {
    expect(toCsv(columns, [])).toBe("Name,Email");
    expect(toCsv(columns, [{ name: "Ada", email: "ada@example.com" }])).toBe(
      "Name,Email\r\nAda,ada@example.com",
    );
  });

  it("quotes fields containing a comma, quote or newline and doubles inner quotes", () => {
    const rows = [{ name: 'Bob "The Builder", Ltd', email: "a\nb" }];
    expect(toCsv(columns, rows)).toBe(
      'Name,Email\r\n"Bob ""The Builder"", Ltd","a\nb"',
    );
  });

  it("emits a blank for a key the row does not have", () => {
    expect(toCsv(columns, [{ name: "Ada" }])).toBe("Name,Email\r\nAda,");
  });

  it("neutralises spreadsheet formula injection in user-supplied text", () => {
    // A lead could name themselves =HYPERLINK(...) — Excel would execute it.
    const rows = [
      { name: "=1+1", email: "@sum(A1)" },
      { name: "+44 7700 900000", email: "-5 star" },
    ];
    expect(toCsv(columns, rows)).toBe(
      "Name,Email\r\n'=1+1,'@sum(A1)\r\n'+44 7700 900000,'-5 star",
    );
  });

  it("leaves a negative number alone — it is not a formula", () => {
    const cols = [
      { key: "amount_pence", label: "Amount", kind: "money-pence" as const },
    ];
    expect(toCsv(cols, [{ amount_pence: -500 }])).toBe("Amount\r\n-5.00");
  });
});

describe("csvFilename", () => {
  it("names the file after the table and the export date", () => {
    expect(csvFilename("leads", new Date("2026-07-27T13:18:37Z"))).toBe(
      "quibo-leads-2026-07-27.csv",
    );
  });
});
