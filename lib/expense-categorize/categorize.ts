/**
 * Validate a categorise response and assemble proposals.
 *
 * PURE: takes the raw response text, returns proposals or a message. Failure is
 * never a throw, matching `parseBankStatementResponse`.
 *
 * The ordering in here is the whole safety argument. The deny list is applied
 * BEFORE the model's answer is honoured, so no amount of confidence can talk
 * spend past it; and anything the model could not place, or placed outside the
 * config, becomes a question rather than a category.
 */

import { z } from "zod";
import {
  expenseCategoryById,
  NEVER_ALLOWABLE,
} from "@/config/expense-categories";
import {
  describeSchemaError,
  extractJsonObject,
} from "@/lib/statement-parse/protocol";
import { matchCardBillPayment } from "./card-bill-payment";
import type { MerchantGroup, Proposal } from "./types";
import { asProposal } from "./types";

/**
 * Longest `reason` accepted from the model.
 *
 * `ProposalOutcome.reason` is annotated "One short sentence, safe to show a
 * customer", and all THREE outcomes that carry one — `proposed`,
 * `unplaceable`, and `personal` — carry the model's string through verbatim —
 * so this bound is the only thing standing between unvalidated model output
 * and a subbie's screen. The prompt does ask
 * for one short sentence ("Keep each reason to one short sentence describing
 * what the merchant sells"), but the prompt is never the gate: a model that
 * returns a paragraph, or claiming language like "fully deductible, claim the
 * whole amount", produces output that validates and renders perfectly.
 *
 * 200 characters, chosen from the shape of text we expect back rather than
 * plucked: the longest `hint` in config/expense-categories.ts — the vocabulary
 * the model is given for "what this merchant sells" — is 147 characters, so this
 * leaves real headroom while staying far below any paragraph. Too tight costs a
 * rejected batch, which is loud and recoverable; unbounded costs a claiming
 * argument shown to a customer as if we had written it.
 */
const REASON_MAX_CHARS = 200;

/**
 * zod rather than hand-rolled guards, for the same reason
 * lib/statement-parse/protocol.ts gives: this validates LANGUAGE-MODEL output,
 * where a hand-written guard's missed branch becomes a silent acceptance.
 *
 * `category` is a plain string here, not an enum: the config is the authority on
 * which ids exist, and checking it below lets an out-of-config value degrade to
 * "ask the customer" instead of failing the whole batch.
 */
const responseSchema = z.object({
  assignments: z.array(
    z.object({
      merchantKey: z.string(),
      category: z.string(),
      confidence: z.enum(["high", "medium", "low"]),
      personalReason: z
        .enum(["food_shopping", "ordinary_clothing", "other"])
        .nullable(),
      /**
       * Bounded and single-line, NOT a bare `z.string()`. See REASON_MAX_CHARS
       * for the length. The newline rule is not cosmetic: a multi-line reason is
       * by definition not the one short sentence the contract promises, and a
       * line break is how a paragraph — or a forged second line on an
       * operator-facing surface — arrives inside a field documented as safe to
       * show a customer.
       *
       * A violation is a schema failure, so it comes back through
       * `describeSchemaError` as a PATH only ("assignments.0.reason") and never
       * echoes the offending text, matching the position/count-only discipline
       * of the structural errors below.
       */
      reason: z
        .string()
        .max(REASON_MAX_CHARS)
        .regex(/^[^\r\n]*$/),
    }),
  ),
});

export type ModelAssignment = z.infer<
  typeof responseSchema
>["assignments"][number];
export type CategorizeGroupsResult =
  | { ok: false; error: string }
  | {
      ok: true;
      value: readonly Proposal[];
      modelAssignments: readonly ModelAssignment[];
    };

/**
 * The deny-list entry matching this group, or `null`.
 *
 * Checks the normalised key and every line's description, case-insensitively,
 * so an entry catches spend however the narrative was printed.
 *
 * The list Aaron confirmed on 5 Aug 2026 covers fines and penalties, the trader's
 * own drawings or wages, and their personal tax and National Insurance. It is
 * deliberately narrow, because `includes` is blunt — see the constant's own note.
 *
 * WHAT THIS DOES NOT CATCH, so a caller never mistakes a `null` for "allowable":
 * client entertaining (indistinguishable from allowable subsistence by narrative),
 * and ordinary non-protective clothing and non-business food (both judgements
 * about what the spend was FOR — handled by customer confirmation instead).
 *
 * Capital spend is NOT a gap in this list. Under Aaron's cash basis (7 Aug 2026)
 * a tool or item of plant is an ordinary expense in the year it is paid, so it is
 * classified into `tools_and_equipment` and confirmed like any other cost — there
 * is nothing here for the deny list to catch or to route elsewhere.
 */
export function matchNeverAllowable(group: MerchantGroup): string | null {
  const haystacks = [
    group.merchantKey.toLowerCase(),
    ...group.lines.map((line) => line.description.toLowerCase()),
  ];

  for (const entry of NEVER_ALLOWABLE) {
    if (haystacks.some((text) => text.includes(entry))) return entry;
  }
  return null;
}

/**
 * Validate a raw model response against the groups it was asked about.
 *
 * Fails the whole batch on a structural problem — a missing merchant, an
 * invented one, a duplicate — because each means the model was not answering the
 * question asked, and a partially-answered batch silently drops spend. Degrades
 * a single unrecognised or out-of-config category to `unplaceable` instead,
 * because that is a legitimate answer about one merchant rather than a broken
 * response.
 */
export function categorizeGroups(
  groups: readonly MerchantGroup[],
  rawResponse: string,
): CategorizeGroupsResult {
  const extracted = extractJsonObject(rawResponse);
  if (!extracted.ok) return extracted;

  const parsed = responseSchema.safeParse(extracted.value);
  if (!parsed.success) {
    return { ok: false, error: describeSchemaError(parsed.error) };
  }

  // Structural errors below name a POSITION and/or a COUNT, never a merchant
  // key, description, or amount. A merchantKey is transcribed narrative (it
  // falls back to the raw description when normalisation would empty it — see
  // merchant.ts), and an invented key is unvalidated model output with no
  // length or character limit, so interpolating either into an error string
  // headed for a log would smuggle customer narrative (or a forged log line)
  // out through the one channel meant to carry none of it. The caller already
  // holds `groups`, so a position is enough to find the actual merchant.
  const byKey = new Map<string, (typeof parsed.data.assignments)[number]>();
  for (const [index, assignment] of parsed.data.assignments.entries()) {
    if (byKey.has(assignment.merchantKey)) {
      return {
        ok: false,
        error: `response repeated the merchant at index ${index} of ${parsed.data.assignments.length}`,
      };
    }
    byKey.set(assignment.merchantKey, assignment);
  }

  const asked = new Set(groups.map((group) => group.merchantKey));
  const invented = [...byKey.keys()].filter((key) => !asked.has(key));
  if (invented.length > 0) {
    return {
      ok: false,
      error: `response named ${invented.length} merchantKey(s) that were not sent`,
    };
  }

  const proposals: Proposal[] = [];
  for (const group of groups) {
    const assignment = byKey.get(group.merchantKey);

    // Deny list first, so confidence cannot override it. Two lists checked as
    // one gate: Aaron's regulated `NEVER_ALLOWABLE` content, and — since
    // card-statement intake landed — his ruling that a bill payment settling a
    // credit card is not a business cost at all (see card-bill-payment.ts for
    // why that ruling is a dedicated matcher rather than more entries here).
    // Both emit the same `never_allowable` outcome, so nothing downstream needs
    // to tell them apart.
    const denied = matchNeverAllowable(group) ?? matchCardBillPayment(group);
    if (denied !== null) {
      proposals.push(
        asProposal({
          group,
          outcome: { kind: "never_allowable", matched: denied },
        }),
      );
      continue;
    }
    // A valid response may leave a merchant unidentified. Record the safe
    // exclusion so the job completes without inventing an expense category.
    if (!assignment) {
      proposals.push(
        asProposal({
          group,
          outcome: {
            kind: "unplaceable",
            reason:
              "The AI could not identify this payment as a business expense.",
          },
        }),
      );
      continue;
    }
    if (
      assignment.category !== "personal" &&
      assignment.personalReason !== null
    ) {
      return {
        ok: false,
        error: "assignments.personalReason must be null for this category",
      };
    }

    // Ordered AFTER the deny list so Aaron's regulated list still wins, and
    // BEFORE the category lookup because `personal` is deliberately not an
    // ExpenseCategoryId and would otherwise fall through as unrecognised.
    if (assignment.category === "personal") {
      if (assignment.personalReason === null) {
        return {
          ok: false,
          error: "assignments.personalReason must describe personal spending",
        };
      }
      // Fail toward asking on the model's weakest calls. A shaky "probably
      // personal" that silently defaults to excluded is an under-claim the
      // customer cannot see, so it becomes a real question instead. Same move
      // this function already makes for an out-of-config category below.
      if (assignment.confidence === "low") {
        proposals.push(
          asProposal({
            group,
            outcome: { kind: "unplaceable", reason: assignment.reason },
          }),
        );
        continue;
      }
      proposals.push(
        asProposal({
          group,
          outcome: {
            kind: "personal",
            confidence: assignment.confidence,
            reason: assignment.reason,
            personalReason: assignment.personalReason,
          },
        }),
      );
      continue;
    }

    if (assignment.category === "unknown") {
      proposals.push(
        asProposal({
          group,
          outcome: { kind: "unplaceable", reason: assignment.reason },
        }),
      );
      continue;
    }

    const category = expenseCategoryById(assignment.category);
    if (category === undefined) {
      // The schema should have prevented this at the API. Reaching here means
      // something upstream is already wrong, so fail toward asking.
      proposals.push(
        asProposal({
          group,
          outcome: {
            kind: "unplaceable",
            reason: "The suggested category is not one we recognise.",
          },
        }),
      );
      continue;
    }

    proposals.push(
      asProposal({
        group,
        outcome: {
          kind: "proposed",
          category: category.id,
          confidence: assignment.confidence,
          reason: assignment.reason,
        },
      }),
    );
  }

  return {
    ok: true,
    value: proposals,
    modelAssignments: parsed.data.assignments,
  };
}
