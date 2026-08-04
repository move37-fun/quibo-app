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
import type { ParseResult } from "@/lib/statement-parse/types";
import type { MerchantGroup, Proposal } from "./types";
import { asProposal } from "./types";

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
      reason: z.string(),
    }),
  ),
});

/**
 * The deny-list entry matching this group, or `null`.
 *
 * Checks the normalised key and every line's description, case-insensitively,
 * so an entry catches spend however the narrative was printed.
 *
 * Returns `null` for everything today because `NEVER_ALLOWABLE` is empty
 * pending Aaron — see the note on that constant.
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
export function categoriseGroups(
  groups: readonly MerchantGroup[],
  rawResponse: string,
): ParseResult<readonly Proposal[]> {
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
  for (const [index, group] of groups.entries()) {
    const assignment = byKey.get(group.merchantKey);
    if (!assignment) {
      return {
        ok: false,
        error: `response omitted the merchant at index ${index} of ${groups.length}`,
      };
    }

    // Deny list first, so confidence cannot override it.
    const denied = matchNeverAllowable(group);
    if (denied !== null) {
      proposals.push(
        asProposal({
          group,
          outcome: { kind: "never_allowable", matched: denied },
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

  return { ok: true, value: proposals };
}
