import { describe, expect, it } from "vitest";
import { RECONCILIATION_LEAK_MARKERS } from "@/lib/statement-parse/protocol";
import {
  BANK_RESPONSE_JSON_SCHEMA,
  CARD_RESPONSE_JSON_SCHEMA,
  CIS_RESPONSE_JSON_SCHEMA,
} from "@/lib/statement-parse/response-schema";

/** Walk every node of a JSON-schema object. */
function walk(
  node: unknown,
  visit: (key: string, value: Record<string, unknown>) => void,
  key = "$root",
): void {
  if (typeof node !== "object" || node === null) return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit, key);
    return;
  }
  const obj = node as Record<string, unknown>;
  visit(key, obj);
  for (const [childKey, child] of Object.entries(obj)) {
    walk(child, visit, childKey);
  }
}

describe("BANK_RESPONSE_JSON_SCHEMA", () => {
  it("is an object schema with the transaction and unreadable arrays", () => {
    expect(BANK_RESPONSE_JSON_SCHEMA.type).toBe("object");
    const props = BANK_RESPONSE_JSON_SCHEMA.properties as Record<
      string,
      unknown
    >;
    expect(props).toHaveProperty("transactions");
    expect(props).toHaveProperty("unreadable");
    expect(props).toHaveProperty("statementCurrency");
  });

  it("types EVERY amount field as string, never number", () => {
    // THE trap. A JSON number is IEEE-754 the instant it is parsed, which would
    // destroy the exact-integer-pence guarantee that makes the gate's zero
    // tolerance affordable — and every test would still pass, because the
    // statements would still appear to reconcile.
    const amountKeys = [
      "openingBalance",
      "closingBalance",
      "moneyIn",
      "moneyOut",
      "runningBalance",
    ];
    const offenders: string[] = [];
    walk(BANK_RESPONSE_JSON_SCHEMA, (key, value) => {
      if (!amountKeys.includes(key)) return;
      const serialized = JSON.stringify(value);
      if (/"type"\s*:\s*"number"|"type"\s*:\s*"integer"/.test(serialized)) {
        offenders.push(key);
      }
    });
    expect(offenders).toEqual([]);
  });

  it("requires `unreadable` rather than letting it default to absent", () => {
    // The library deliberately does NOT default this to []. If the key can be
    // omitted we cannot tell "read everything confidently" from "forgot to report
    // the gaps", and guessing the benign reading defeats the escape hatch.
    const required = BANK_RESPONSE_JSON_SCHEMA.required as string[];
    expect(required).toContain("unreadable");
    expect(required).toContain("transactions");
    expect(required).toContain("statementCurrency");
  });

  it("never requires documentKind — the bank/card asymmetry is deliberate", () => {
    // The bank contract's `documentKind` is OPTIONAL on purpose: it is live in
    // production, and a required field would fail every live bank parse the
    // first time the model omitted it, for a check the bank side never needed
    // before credit-card intake existed (unlike the card contract, which is
    // brand new and REQUIRES it — see CARD_RESPONSE_JSON_SCHEMA's own test).
    // A future ".nullish()" → "z.enum()" "tidy-up" on the bank schema would put
    // this key back in `required` and oblige the model to classify — this pins
    // it out.
    expect(BANK_RESPONSE_JSON_SCHEMA.required as string[]).not.toContain(
      "documentKind",
    );
  });

  it("closes every object to additional properties", () => {
    // Structured outputs require additionalProperties: false on all objects.
    const open: string[] = [];
    walk(BANK_RESPONSE_JSON_SCHEMA, (key, value) => {
      if (value.type !== "object") return;
      if (value.additionalProperties !== false) open.push(key);
    });
    expect(open).toEqual([]);
  });

  it("carries no $schema key", () => {
    // z.toJSONSchema() emits a top-level "$schema":
    // "https://json-schema.org/draft/2020-12/schema". Structured outputs may reject
    // an unrecognised top-level keyword, and it carries no meaning for the API, so
    // it is stripped rather than sent and hoped for.
    expect(BANK_RESPONSE_JSON_SCHEMA).not.toHaveProperty("$schema");
  });

  it("expresses nullable amounts as anyOf[string, null], not as a number", () => {
    // Pinning the emitted shape means a zod upgrade that changes it — or worse,
    // coerces a numeric type — fails loudly instead of silently widening the wire
    // format. THIS TRIPWIRE HAS ALREADY EARNED ITS KEEP: zod emitted this anyOf form
    // through 4.4.x and switched to `{ type: ["string", "null"] }` in 4.5, which
    // Anthropic rejects (see the next test). The shape is now normalised by
    // expandTypeArrays rather than inherited, so this asserts OUR format.
    const props = BANK_RESPONSE_JSON_SCHEMA.properties as Record<
      string,
      unknown
    >;
    expect(props.openingBalance).toEqual({
      anyOf: [{ type: "string" }, { type: "null" }],
    });
  });

  it("never types a node as an ARRAY of types, anywhere", () => {
    // The rule the test above is one instance of, checked where the API actually
    // applies it. `{"type": ["string", "null"]}` is on Anthropic's published list of
    // UNSUPPORTED structured-output constructs, so a single such node rejects the
    // whole request — and it would surface as a failed parse of a real customer's
    // statement, not as a test failure. zod 4.5 produced eight of them here; asserting
    // only openingBalance would have found one and left seven.
    const arrayTyped: string[] = [];
    walk(BANK_RESPONSE_JSON_SCHEMA, (key, value) => {
      if (Array.isArray(value.type)) arrayTyped.push(key);
    });
    expect(arrayTyped).toEqual([]);
  });

  it("never leaks the reconciliation rule through a field description", () => {
    // The schema is a new surface that reaches the model. A description reading
    // "must balance against the closing balance" would be exactly the leak
    // RECONCILIATION_LEAK_MARKERS exists to prevent.
    const serialized = JSON.stringify(BANK_RESPONSE_JSON_SCHEMA).toLowerCase();
    const leaked = RECONCILIATION_LEAK_MARKERS.filter((marker) =>
      serialized.includes(marker.toLowerCase()),
    );
    expect(leaked).toEqual([]);
  });

  it("deep-freezes nested nodes, not just the root", () => {
    // Object.freeze is shallow. Freezing only the root would leave
    // properties.transactions.items.properties.date (and every other nested node)
    // writable, so a caller — including the request-assembly code that consumes this
    // constant in a later task — could silently flip an amount's "type" to "number"
    // and reopen the exact IEEE-754 trap this module exists to close off.
    //
    // Verified empirically (see task-3-report.md) that vitest's module transform runs
    // this file in strict mode, so writing to a frozen object throws rather than
    // failing silently — hence `toThrow()` rather than an assert-on-value-after check.
    const props = BANK_RESPONSE_JSON_SCHEMA.properties as Record<
      string,
      unknown
    >;
    const transactions = props.transactions as Record<string, unknown>;
    const items = transactions.items as Record<string, unknown>;
    const itemProps = items.properties as Record<string, unknown>;
    const dateNode = itemProps.date as { type: string };

    expect(Object.isFrozen(dateNode)).toBe(true);
    expect(() => {
      dateNode.type = "number";
    }).toThrow();
    // The write must not have partially landed either.
    expect(dateNode.type).toBe("string");
  });
});

describe("CIS_RESPONSE_JSON_SCHEMA", () => {
  const props = (
    CIS_RESPONSE_JSON_SCHEMA as { properties: Record<string, unknown> }
  ).properties;

  it("describes every field the CIS response carries", () => {
    expect(Object.keys(props).sort()).toEqual(
      [
        "amountDeducted",
        "amountLiableToDeduction",
        "contractorName",
        "costOfMaterials",
        "deductionRate",
        "employerRef",
        "grossAmountPaid",
        "netAmountPaid",
        "nonCisAdjustment",
        "paymentRows",
        "periodEnd",
        "unreadable",
      ].sort(),
    );
  });

  it("types every amount as a STRING, never a number", () => {
    // A JSON number becomes an IEEE-754 double the instant it is parsed, which would
    // destroy the exact-integer-pence guarantee the deduction gate's ±1p tolerance
    // depends on.
    for (const field of [
      "grossAmountPaid",
      "costOfMaterials",
      "amountLiableToDeduction",
      "amountDeducted",
      "netAmountPaid",
      "nonCisAdjustment",
      "deductionRate",
    ]) {
      expect(JSON.stringify(props[field])).not.toContain('"number"');
      expect(JSON.stringify(props[field])).toContain('"string"');
    }
    const rows = JSON.stringify(props.paymentRows);
    expect(rows).toContain('"grossAmountPaid"');
    expect(rows).toContain('"nonCisAdjustment"');
    expect(rows).toContain('"amountDeducted"');
    expect(rows).toContain('"netAmountPaid"');
    expect(rows).not.toContain('"number"');
  });

  it("requires plain-string non-CIS adjustments on the wire", () => {
    expect(props.nonCisAdjustment).toEqual({ type: "string" });
    expect(CIS_RESPONSE_JSON_SCHEMA.required as string[]).toContain(
      "nonCisAdjustment",
    );
    const rows = props.paymentRows as {
      items: { properties: Record<string, unknown>; required: string[] };
    };
    expect(rows.items.properties.nonCisAdjustment).toEqual({ type: "string" });
    expect(rows.items.required).toContain("nonCisAdjustment");
  });

  it("emits anyOf for nullable fields, never a type ARRAY", () => {
    // Not cosmetic: an array-valued `type` is on Anthropic's published list of
    // constructs structured outputs do NOT support, so the API rejects it. zod emitted
    // anyOf through 4.4.x and switched to the array form in 4.5 — which turned a
    // dependency bump into a silently broken parse.
    expect(JSON.stringify(CIS_RESPONSE_JSON_SCHEMA)).not.toMatch(
      /"type":\s*\[/,
    );
    expect(JSON.stringify(props.contractorName)).toContain("anyOf");
  });

  it("closes every object to additional properties", () => {
    expect(
      (CIS_RESPONSE_JSON_SCHEMA as { additionalProperties?: unknown })
        .additionalProperties,
    ).toBe(false);
  });

  it("carries no top-level $schema keyword", () => {
    expect(CIS_RESPONSE_JSON_SCHEMA).not.toHaveProperty("$schema");
  });

  it("is deep-frozen, so no caller can reopen an amount to number", () => {
    expect(Object.isFrozen(CIS_RESPONSE_JSON_SCHEMA)).toBe(true);
    expect(Object.isFrozen(props.grossAmountPaid)).toBe(true);
  });
});

describe("CARD_RESPONSE_JSON_SCHEMA", () => {
  const props = (
    CARD_RESPONSE_JSON_SCHEMA as { properties: Record<string, unknown> }
  ).properties;

  it("describes every field the card response carries, including documentKind", () => {
    expect(Object.keys(props).sort()).toEqual(
      [
        "cardLabel",
        "documentKind",
        "newBalance",
        "periodEnd",
        "periodStart",
        "previousBalance",
        "transactions",
        "unreadable",
      ].sort(),
    );
  });

  it("requires documentKind, so a response cannot omit the identity check", () => {
    // documentKind is what makes the source_mismatch refusal possible — an
    // absent key here would be indistinguishable from "the model forgot to say".
    const required = CARD_RESPONSE_JSON_SCHEMA.required as string[];
    expect(required).toContain("documentKind");
  });

  it("closes documentKind to the three known values, never a free string", () => {
    expect(props.documentKind).toEqual({
      type: "string",
      enum: ["credit_card_statement", "bank_statement", "other"],
    });
  });

  it("types EVERY amount field as string, never number", () => {
    // Same trap as the bank schema: an IEEE-754 double would destroy the
    // exact-integer-pence guarantee the card gate's zero tolerance depends on.
    const amountKeys = [
      "previousBalance",
      "newBalance",
      "purchase",
      "paymentOrCredit",
    ];
    const offenders: string[] = [];
    (function walk(node: unknown, key = "$root"): void {
      if (typeof node !== "object" || node === null) return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item, key);
        return;
      }
      const obj = node as Record<string, unknown>;
      if (amountKeys.includes(key)) {
        const serialized = JSON.stringify(obj);
        if (/"type"\s*:\s*"number"|"type"\s*:\s*"integer"/.test(serialized)) {
          offenders.push(key);
        }
      }
      for (const [childKey, child] of Object.entries(obj))
        walk(child, childKey);
    })(CARD_RESPONSE_JSON_SCHEMA);
    expect(offenders).toEqual([]);
  });

  it("closes every object to additional properties", () => {
    // Walks every node, like the bank block above — checking only the top level
    // would miss an open nested object (e.g. an item in `transactions`).
    const open: string[] = [];
    walk(CARD_RESPONSE_JSON_SCHEMA, (key, value) => {
      if (value.type !== "object") return;
      if (value.additionalProperties !== false) open.push(key);
    });
    expect(open).toEqual([]);
  });

  it("carries no top-level $schema keyword", () => {
    expect(CARD_RESPONSE_JSON_SCHEMA).not.toHaveProperty("$schema");
  });

  it("never leaks the reconciliation rule through a field description", () => {
    const serialized = JSON.stringify(CARD_RESPONSE_JSON_SCHEMA).toLowerCase();
    const leaked = RECONCILIATION_LEAK_MARKERS.filter((marker) =>
      serialized.includes(marker.toLowerCase()),
    );
    expect(leaked).toEqual([]);
  });

  it("is deep-frozen, so no caller can reopen an amount to number", () => {
    expect(Object.isFrozen(CARD_RESPONSE_JSON_SCHEMA)).toBe(true);
    expect(Object.isFrozen(props.previousBalance)).toBe(true);
  });
});
