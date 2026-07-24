/**
 * Pre-submit declaration — single source of truth for the wording the subbie must
 * confirm before their return is submitted.
 *
 * This is a compliance gate required by Aaron (accountant, owns tax-correctness
 * sign-off): a flat, four-statement confirmation shown to EVERY user before the
 * Submit control activates. No risk-scoring, no branching — the four statements are
 * fixed and always all required.
 *
 * Shared by the client gate (components/declaration/DeclarationGate.tsx), the server
 * re-validation (app/api/return-declaration/route.ts + lib/declarations/store.ts), so
 * the copy and the stored evidence can never drift. `DECLARATION_VERSION` is stored
 * alongside each record so we can prove exactly which wording was agreed to.
 */

/**
 * Version of the statement wording below. Bump (date-stamped) whenever any statement
 * text changes, so historical records stay attributable to what was actually shown.
 */
export const DECLARATION_VERSION = "2026-07-01";

/**
 * The four statements, verbatim. Order is the display order. `id` is the stable key
 * used for the form field, the API payload, and the database column (`confirm_<id>`).
 */
export const DECLARATION_STATEMENTS = [
  {
    id: "accurate",
    text: "Everything on this return is true and accurate to the best of my knowledge.",
  },
  {
    id: "personally_responsible",
    text: "I understand I am personally responsible for the figures on this return, not Quibo.",
  },
  {
    id: "checked_income_expenses",
    text: "I have checked and approve all income and expenses claimed.",
  },
  {
    id: "nothing_omitted",
    text: "Nothing else should be included on this return.",
  },
] as const;

export type DeclarationStatementId =
  (typeof DECLARATION_STATEMENTS)[number]["id"];

/** The statement ids, for iterating/validating without re-listing them. */
export const DECLARATION_STATEMENT_IDS: readonly DeclarationStatementId[] =
  DECLARATION_STATEMENTS.map((s) => s.id);
