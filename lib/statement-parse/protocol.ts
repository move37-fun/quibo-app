/**
 * Shared prompt scaffolding and response extraction for statement parsing.
 *
 * Provider-neutral and PURE: no network, no secrets, no `server-only`, so unit
 * tests, future route handlers and future sandbox probes can all import it.
 * Mirrors the split in lib/bank-feed/protocol.ts, where the pure protocol lives
 * apart from the transport that speaks to a vendor.
 *
 * The transport (a later PR) attaches the file itself as a document or image
 * block and sends the text below as the instruction. Nothing here transmits
 * anything.
 */

import { z } from "zod";
import type { ParseResult, UnreadableNote } from "./types";

/**
 * NO SAMPLING PARAMETER IS SENT WITH A PARSE CALL. Deliberately absent, not
 * forgotten — do not reintroduce one.
 *
 * This module used to export `PARSE_TEMPERATURE = 0`, on the reasoning that a
 * temperature of zero narrows output variance. That reasoning was always
 * secondary (the RECONCILIATION GATE is the guarantee, never the temperature),
 * and the parameter is now actively harmful: `temperature`, `top_p` and `top_k`
 * were REMOVED from the Messages API on every current model. A request carrying
 * one is rejected with a 400 on Opus 5, Opus 4.8/4.7 and Fable 5, and on
 * Sonnet 5 any non-default value is rejected — which `0` is.
 *
 * The trap this leaves behind is worth spelling out, because nothing in this
 * directory would have caught it: an exported constant named "sampling
 * temperature for every parse call" reads as a setting the transport is
 * supposed to pass. The first author to wire the transport would have passed
 * it and had EVERY parse request fail — at runtime in a Worker, against real
 * customer statements, not in CI. Removing the constant removes the invitation.
 *
 * Control output variance through the prompt and `output_config.effort`
 * instead, and keep trusting the gate rather than the sampler.
 */

/**
 * Phrases that must NEVER appear in a parse prompt.
 *
 * The single most important and least obvious decision in this design: the model
 * is never told the reconciliation rule. A model that knows
 * `opening + credits − debits = closing` will SATISFY it — inventing the
 * transaction that closes the gap — and the result arrives looking like success.
 * The gate only detects invention while it remains an INDEPENDENT check, which
 * requires the verifier's rule be unknown to the producer.
 *
 * Exported so each document type's prompt test asserts the same list. This is
 * the guard against a future edit "helpfully" explaining the maths to the model.
 */
export const RECONCILIATION_LEAK_MARKERS: readonly string[] = [
  "reconcil",
  "must equal",
  "should equal",
  "must match",
  "adds up",
  "add up",
  "balance check",
  "cross-check",
  "opening +",
  "sum of all",
  "total of all",
];

/**
 * How every money value must be written.
 *
 * Amounts are STRINGS, not JSON numbers, and that is not stylistic: a JSON
 * number becomes an IEEE-754 double the instant `JSON.parse` touches it, and
 * 1234.56 has no exact double. The exactness would be gone before we could act
 * on it. A string preserves the digits the model actually read.
 */
const AMOUNT_RULES = `Money values:
- Write every amount as a STRING of digits with an optional single decimal point and at most two decimal places, e.g. "1234.56" or "0.00".
- Copy the digits exactly as printed. Never round, scale, convert a currency, or reformat.
- Do not include a currency symbol or thousands separators.`;

/**
 * The rules that make "flag, never invent" followable.
 *
 * Note what is NOT here: any statement of the arithmetic the gate will apply.
 * The prohibitions are absolute ("every number must be printed on the
 * document") and never hint at a relationship between figures.
 */
const INTEGRITY_RULES = `Rules you must not break:
- Do not calculate, derive, total, estimate or infer ANY figure. Every number you return must be printed on the document in front of you.
- Do not add, remove, merge or split a line. One printed line becomes one entry, in the order printed.
- If anything is illegible, cropped, obscured, torn, smudged or ambiguous, add an entry to "unreadable" saying where it is and why, and DO NOT emit an entry for it.
- An incomplete answer with an accurate "unreadable" list is CORRECT and expected. A complete-looking answer containing a guessed figure is a serious error.
- Never guess a date. If a line's year is not printed anywhere on the document, record the line in "unreadable" instead.
- Always include the "unreadable" key. Use an empty array only when you read every figure with full confidence.
- Return ONE JSON object and nothing else: no prose, no explanation, no markdown fences.`;

/** Assemble a prompt from a role line, a JSON shape, and any document-specific rules. */
export function buildPrompt(parts: {
  /** One line saying what document this is and that only printed text is wanted. */
  role: string;
  /** The literal JSON shape the model must return. */
  shape: string;
  /** Rules specific to this document type, appended after the shared ones. */
  specificRules?: string;
}): string {
  return [
    parts.role,
    "",
    "Return exactly this JSON shape:",
    parts.shape,
    "",
    AMOUNT_RULES,
    "",
    INTEGRITY_RULES,
    ...(parts.specificRules ? ["", parts.specificRules] : []),
  ].join("\n");
}

/**
 * Schema for the shared `unreadable` array.
 *
 * `zod` rather than hand-rolled guards, unlike the neighbouring lib/bank-feed
 * protocol modules. The difference is the input: those map a provider's stable,
 * documented API payload, whereas this validates LANGUAGE-MODEL output, which is
 * unreliable by nature and where a hand-written guard's missed branch becomes a
 * silent acceptance. zod is already a dependency (used by the form components)
 * and is Workers-safe, so this adds nothing to the bundle story.
 */
export const unreadableSchema = z.array(
  z.object({
    where: z.string(),
    reason: z.string(),
  }),
);

/** Narrow the validated shape back to the domain type. */
export function toUnreadableNotes(
  raw: readonly { where: string; reason: string }[],
): UnreadableNote[] {
  return raw.map((note) => ({ where: note.where, reason: note.reason }));
}

/**
 * Pull the single JSON object out of a raw model response.
 *
 * Tolerates a surrounding markdown fence and whitespace, because models add
 * those regardless of instruction and it cannot corrupt a figure. Tolerates
 * NOTHING else: stray prose means the model editorialised, and prose is the
 * shape invention arrives in, so it fails closed.
 */
export function extractJsonObject(raw: string): ParseResult<unknown> {
  let text = raw.trim();
  if (text.length === 0) return { ok: false, error: "empty response" };

  // Strip one ```json … ``` fence if the whole response is wrapped in it.
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(text);
  if (fenced) text = fenced[1].trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "response was not valid JSON" };
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "response was not a JSON object" };
  }

  return { ok: true, value: parsed };
}

/**
 * True when `value` is a real calendar date written exactly as YYYY-MM-DD.
 *
 * The round-trip comparison is what rejects "2025-02-30": `Date.UTC` rolls an
 * out-of-range day into the next month rather than failing, so a shape-only
 * regex would accept a date that does not exist.
 */
export function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const [year, month, day] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ];
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Whole days since the Unix epoch for an ISO date, for exact day arithmetic.
 *
 * UTC throughout, so no local-timezone offset can shift a statement period
 * across a day boundary — the bug that would make two adjacent statements look
 * like they overlap. Assumes `isIsoDate(value)` already passed.
 */
export function isoDateToUtcDays(value: string): number {
  const [year, month, day] = value.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

/**
 * Turn a zod failure into one short line naming the offending paths.
 *
 * Kept terse and path-only on purpose: this text may reach an operator-facing
 * surface or a log, and a full zod dump of a statement response would carry
 * transcribed financial data with it.
 */
export function describeSchemaError(error: z.ZodError): string {
  const paths = error.issues
    .slice(0, 5)
    .map((issue) => issue.path.join(".") || "(root)");
  const unique = [...new Set(paths)];
  return `response did not match the expected shape at: ${unique.join(", ")}`;
}
