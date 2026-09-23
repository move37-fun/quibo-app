/**
 * How a caller of a token-capable route proves it may act on a case.
 *
 * MOVED 16 SEP 2026 from `lib/live-questions/answer-ownership.ts`, which
 * described only `POST /api/dashboard/answers`. Stage 4 gives the same two
 * proofs to every route the upload token needs to reach — the authorisation
 * route, the prepared-return route, the return-declaration route and others
 * built on this shared discriminant — and a second, hand-kept copy of the
 * parser is exactly how two ends of one wire drift apart.
 *
 * ⚠️ CLIENT-SAFE ON PURPOSE — no `server-only`, no imports. Client components
 * across the token journey build this value, so one definition describes both
 * ends of the wire rather than a shape each route infers from loose body
 * fields.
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
 * Every route switches on `kind` exhaustively, so a third proof is a compile
 * error rather than a silently unchecked branch — the same discipline
 * `bank_statement_uploads` uses for its own three ownership proofs.
 */

/** A signed-in customer, claiming one of their own adoptable cases. */
export interface SessionCaseOwnership {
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
export interface TokenCaseOwnership {
  kind: "token";
  token: string;
}

export type CaseOwnership = SessionCaseOwnership | TokenCaseOwnership;

/**
 * Narrow an untrusted request body's `ownership` field.
 *
 * Returns null for anything unrecognised — including a body that omits it
 * entirely, which a route may then read as its own legacy `{ leadId }` shape
 * (see, e.g., the answers route's own comment on why that fallback exists and
 * when it can go).
 */
export function parseCaseOwnership(value: unknown): CaseOwnership | null {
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
