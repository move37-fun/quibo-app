import { describe, expect, it } from "vitest";
import { RECONCILIATION_LEAK_MARKERS } from "@/lib/statement-parse/protocol";
import { BANK_RESPONSE_JSON_SCHEMA } from "@/lib/statement-parse/response-schema";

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
    ];
    const offenders: string[] = [];
    walk(BANK_RESPONSE_JSON_SCHEMA, (key, value) => {
      if (!amountKeys.includes(key)) return;
      const serialised = JSON.stringify(value);
      if (/"type"\s*:\s*"number"|"type"\s*:\s*"integer"/.test(serialised)) {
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
    // Verified against zod 4.4.3: `.nullish()` emits
    // { anyOf: [{ type: "string" }, { type: "null" }] }. Pinning it here means a zod
    // upgrade that changed the emission to a bare `type` — or worse, coerced a
    // numeric type — fails loudly instead of silently widening the wire format.
    const props = BANK_RESPONSE_JSON_SCHEMA.properties as Record<
      string,
      unknown
    >;
    expect(props.openingBalance).toEqual({
      anyOf: [{ type: "string" }, { type: "null" }],
    });
  });

  it("never leaks the reconciliation rule through a field description", () => {
    // The schema is a new surface that reaches the model. A description reading
    // "must balance against the closing balance" would be exactly the leak
    // RECONCILIATION_LEAK_MARKERS exists to prevent.
    const serialised = JSON.stringify(BANK_RESPONSE_JSON_SCHEMA).toLowerCase();
    const leaked = RECONCILIATION_LEAK_MARKERS.filter((marker) =>
      serialised.includes(marker.toLowerCase()),
    );
    expect(leaked).toEqual([]);
  });
});
