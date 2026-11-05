/**
 * The structured-output JSON schemas for a bank-statement parse, a CIS-statement
 * parse, and a credit-card-statement parse.
 *
 * DERIVED, never hand-written. `bankResponseSchema`, `cisResponseSchema` and
 * `cardResponseSchema` are already the authority on their response shapes, and
 * each already types every amount as a STRING — because a JSON number becomes an
 * IEEE-754 double the instant it is parsed, which would destroy the
 * exact-integer-pence guarantee that makes the reconciliation/deduction gates'
 * tolerances affordable. Deriving from them means no second document can ever
 * disagree, and the amounts-are-strings rule holds by construction rather than
 * by someone remembering it.
 *
 * This module stays PURE — it imports zod and the schemas it derives from, nothing
 * else. It is inside lib/statement-parse/ deliberately, next to the schemas it
 * derives from, so the two cannot drift apart in review.
 *
 * NOTE this constrains the response only. It does NOT replace validation: the model
 * can still transcribe a wrong figure in a well-formed shape, so
 * parseBankStatementResponse/parseCisStatementResponse/parseCardStatementResponse
 * and reconcileBankStatement/reconcileCisStatement/reconcileCardStatement remain
 * the authority.
 */

import { z } from "zod";
import { bankResponseSchema } from "@/lib/statement-parse/bank-statement";
import { cardResponseSchema } from "@/lib/statement-parse/card-statement";
import { cisResponseSchema } from "@/lib/statement-parse/cis-statement";

/**
 * Recursively set `additionalProperties: false` on every object node.
 *
 * Structured outputs require it, and zod's emitter does not add it for us. Applied
 * after generation rather than by editing the zod schema, because `.strict()` on the
 * zod side would change PARSING behaviour (rejecting responses that carry a harmless
 * extra key) — this must only change what we ASK for, never what the validator accepts.
 */
function closeObjects(node: unknown): void {
  if (typeof node !== "object" || node === null) return;
  if (Array.isArray(node)) {
    for (const item of node) closeObjects(item);
    return;
  }
  const obj = node as Record<string, unknown>;
  if (obj.type === "object") obj.additionalProperties = false;
  for (const value of Object.values(obj)) closeObjects(value);
}

/**
 * Rewrite `{ type: ["string", "null"] }` into `{ anyOf: [{type:"string"},{type:"null"}] }`.
 *
 * ⚠️ NOT COSMETIC. An array-valued `type` is on Anthropic's published list of
 * constructs structured outputs do NOT support, while `anyOf` is supported — so the
 * array form is not a stylistic variant, it is a request the API rejects. zod emitted
 * the `anyOf` form through 4.4.x and switched to the array form in 4.5, which turned
 * a dependency bump into a silently broken parse: the schema still typechecks, still
 * says string-or-null, and every unit test that only asks "is this field a number?"
 * still passes. All eight nullable fields here would have gone out in the rejected
 * shape.
 *
 * Applied here, after generation, for the same reason as closeObjects: the wire
 * format we ASK the model for is ours to own, and inheriting it from whatever the
 * emitter currently prefers is what let this change through in the first place.
 *
 * THROWS on a type array carrying sibling keywords rather than guessing where they
 * belong — `properties`/`items` are per-type and would have to move into the matching
 * branch, while an annotation like `description` would stay outside. `bankResponseSchema`
 * now has NINE nullish fields, not the eight this comment used to claim — the ninth is
 * `documentKind` (added for the credit-card family), and it is a `z.enum`, not a bare
 * nullable string like its eight siblings — the only type here that could plausibly
 * carry a sibling keyword alongside a type array and trip this throw. Verified against
 * the installed zod that it still does not: the conclusion holds, but the reason above
 * no longer follows from "all bare strings" — it now rests on having checked the enum
 * case specifically, not on there being nothing else to check.
 */
function expandTypeArrays(node: unknown): void {
  if (typeof node !== "object" || node === null) return;
  if (Array.isArray(node)) {
    for (const item of node) expandTypeArrays(item);
    return;
  }
  const obj = node as Record<string, unknown>;
  const type = obj.type;
  if (Array.isArray(type)) {
    const siblings = Object.keys(obj).filter((key) => key !== "type");
    if (siblings.length > 0) {
      throw new Error(
        `Cannot expand type array ${JSON.stringify(type)}: it carries sibling ` +
          `keywords ${JSON.stringify(siblings)}, whose branch is ambiguous.`,
      );
    }
    delete obj.type;
    obj.anyOf = type.map((member) => ({ type: member }));
  }
  for (const value of Object.values(obj)) expandTypeArrays(value);
}

/**
 * Recursively freeze every object and array node, depth-first.
 *
 * `Object.freeze` is shallow: freezing only the root would still let a caller write
 * `BANK_RESPONSE_JSON_SCHEMA.properties.openingBalance.type = "number"` and succeed,
 * silently reopening the exact IEEE-754 trap this module exists to close off. Must run
 * AFTER closeObjects — freezing first would make closeObjects' own writes (setting
 * `additionalProperties`) fail.
 */
function deepFreeze(node: unknown): void {
  if (typeof node !== "object" || node === null) return;
  if (Array.isArray(node)) {
    for (const item of node) deepFreeze(item);
    Object.freeze(node);
    return;
  }
  const obj = node as Record<string, unknown>;
  for (const value of Object.values(obj)) deepFreeze(value);
  Object.freeze(obj);
}

// `Parameters<typeof z.toJSONSchema<z.core.$ZodType>>[0]` rather than a named zod type: it
// tracks whatever the installed zod accepts, so a zod major cannot silently widen what we
// pass here.
function buildSchema(
  source: Parameters<typeof z.toJSONSchema<z.core.$ZodType>>[0],
  prepare?: (schema: Record<string, unknown>) => void,
): Record<string, unknown> {
  // `io: "input"` emits the shape we want the MODEL to produce (pre-transform), which
  // is the shape the validator will then read. The output variant would describe the
  // parsed result instead and would not match what we are asking for.
  const schema = z.toJSONSchema(source, {
    io: "input",
    // Inline every definition. A $ref/$defs indirection is harder to eyeball in a
    // review, and this schema is small enough that inlining costs nothing.
    reused: "inline",
  }) as Record<string, unknown>;

  // zod emits a top-level "$schema" pointing at the draft. It carries no meaning for
  // the API and an unrecognised top-level keyword may be rejected outright, so drop it.
  delete schema.$schema;

  // Before closeObjects, so it walks the final tree: an expansion can introduce a new
  // `{ type: "object" }` branch that still needs additionalProperties: false.
  expandTypeArrays(schema);
  closeObjects(schema);
  prepare?.(schema);
  deepFreeze(schema);
  return schema;
}

/**
 * The schema sent as `output_config.format`. Deep-frozen — every object and array node
 * down to the leaves, not just the root — so no caller, including a later task's request
 * assembly, can silently reopen an amount field to `number`.
 */
export const BANK_RESPONSE_JSON_SCHEMA: Record<string, unknown> =
  buildSchema(bankResponseSchema);

/**
 * The CIS equivalent, derived the same way. Every note on the bank constant applies —
 * in particular that the three post-processing steps above are what make this safe to
 * send, and hand-writing a second schema would step straight back into the zod 4.5
 * `type: []` regression the expandTypeArrays header records.
 */
export const CIS_RESPONSE_JSON_SCHEMA: Record<string, unknown> = buildSchema(
  cisResponseSchema,
  (schema) => {
    // Old saved responses may omit these fields, so the Zod reader remains nullish.
    // On the wire the prompt always supplies "0.00" when absent. Requiring plain
    // strings here removes two optional/union grammar branches; the optional nested
    // branch pushed Anthropic's structured-output compiler into an HTTP 400.
    const properties = schema.properties as Record<string, unknown>;
    properties.nonCisAdjustment = { type: "string" };
    (schema.required as string[]).push("nonCisAdjustment");
    const paymentRows = properties.paymentRows as {
      items: { properties: Record<string, unknown>; required: string[] };
    };
    paymentRows.items.properties.nonCisAdjustment = { type: "string" };
    paymentRows.items.required.push("nonCisAdjustment");
  },
);

/**
 * The credit-card equivalent, derived the same way. `documentKind` is a plain
 * `z.enum`, which `z.toJSONSchema` emits as a closed `enum` node with no
 * expansion needed — it carries no free-text description, so it cannot leak the
 * reconciliation rule the way a hand-written field description could.
 */
export const CARD_RESPONSE_JSON_SCHEMA: Record<string, unknown> =
  buildSchema(cardResponseSchema);
