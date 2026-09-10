/**
 * How a caller of `POST /api/dashboard/answers` proves it may write to a case.
 *
 * ⚠️ CLIENT-SAFE ON PURPOSE — no `server-only`, no imports. The two client
 * components that post answers (`ExpenseFormPage`, `LiveQuestionsFlow`) build
 * this value, so one definition describes both ends of the wire rather than a
 * shape the route infers from loose body fields.
 *
 * ⛔ NEITHER MEMBER IS A CREDENTIAL ON ITS OWN. This is a CLAIM about how the
 * caller wants to be checked, never the check itself:
 *
 * - `session` carries a `leadId`, and that lead id is re-derived server-side
 *   against `findAdoptableCases(profile.email)` — the session's own verified
 *   address — before a single row is written. A lead outside that set 404s.
 * - `token` carries the upload token, and the lead is resolved from it
 *   server-side via `findLeadForUnexpiredToken`. It deliberately carries NO
 *   lead id: there is nothing for a caller to assert, which is what keeps this
 *   branch out of reach of case enumeration.
 *
 * The route switches exhaustively, so a third proof is a compile error rather
 * than a silently unchecked branch — the same discipline
 * `bank_statement_uploads` uses for its own three ownership proofs.
 */

/** A signed-in customer, claiming one of their own adoptable cases. */
export interface SessionAnswerOwnership {
  kind: "session";
  leadId: string;
}

/**
 * The holder of a case's upload link.
 *
 * ⛔ NO `leadId` FIELD, AND ADDING ONE WOULD BE THE BUG. The route resolves the
 * lead from the token alone; a body-supplied lead id here would be an
 * attacker-chosen case with no check between it and the write.
 */
export interface TokenAnswerOwnership {
  kind: "token";
  token: string;
}

export type AnswerOwnership = SessionAnswerOwnership | TokenAnswerOwnership;

/**
 * Narrow an untrusted request body's `ownership` field.
 *
 * Returns null for anything unrecognised — including a body that omits it
 * entirely, which the route then reads as the legacy `{ leadId }` shape (see
 * its own comment on why that fallback exists and when it can go).
 */
export function parseAnswerOwnership(value: unknown): AnswerOwnership | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as {
    kind?: unknown;
    leadId?: unknown;
    token?: unknown;
  };

  if (candidate.kind === "session") {
    return typeof candidate.leadId === "string" && candidate.leadId.length > 0
      ? { kind: "session", leadId: candidate.leadId }
      : null;
  }
  if (candidate.kind === "token") {
    // ⛔ `candidate.leadId` is NOT read here, deliberately, even though a client
    // may well send one alongside. Reading it is the whole attack.
    return typeof candidate.token === "string" && candidate.token.length > 0
      ? { kind: "token", token: candidate.token }
      : null;
  }
  return null;
}
