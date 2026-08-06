/**
 * The structured-output JSON schema for a bank-statement parse.
 *
 * DERIVED, never hand-written. `bankResponseSchema` in bank-statement.ts is already
 * the authority on the response shape, and it already types every amount as a STRING —
 * because a JSON number becomes an IEEE-754 double the instant it is parsed, which
 * would destroy the exact-integer-pence guarantee that makes the reconciliation gate's
 * zero tolerance affordable. Deriving from it means no second document can ever
 * disagree, and the amounts-are-strings rule holds by construction rather than by
 * someone remembering it.
 *
 * This module stays PURE — it imports zod and the schema, nothing else. It is inside
 * lib/statement-parse/ deliberately, next to the schema it derives from, so the two
 * cannot drift apart in review.
 *
 * NOTE this constrains the response only. It does NOT replace validation: the model
 * can still transcribe a wrong figure in a well-formed shape, so
 * parseBankStatementResponse and reconcileBankStatement remain the authority.
 */

import { z } from "zod";
import { bankResponseSchema } from "@/lib/statement-parse/bank-statement";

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

function buildSchema(): Record<string, unknown> {
  // `io: "input"` emits the shape we want the MODEL to produce (pre-transform), which
  // is the shape the validator will then read. The output variant would describe the
  // parsed result instead and would not match what we are asking for.
  const schema = z.toJSONSchema(bankResponseSchema, {
    io: "input",
    // Inline every definition. A $ref/$defs indirection is harder to eyeball in a
    // review, and this schema is small enough that inlining costs nothing.
    reused: "inline",
  }) as Record<string, unknown>;

  // zod emits a top-level "$schema" pointing at the draft. It carries no meaning for
  // the API and an unrecognised top-level keyword may be rejected outright, so drop it.
  delete schema.$schema;

  closeObjects(schema);
  deepFreeze(schema);
  return schema;
}

/**
 * The schema sent as `output_config.format`. Deep-frozen — every object and array node
 * down to the leaves, not just the root — so no caller, including a later task's request
 * assembly, can silently reopen an amount field to `number`.
 */
export const BANK_RESPONSE_JSON_SCHEMA: Record<string, unknown> = buildSchema();
