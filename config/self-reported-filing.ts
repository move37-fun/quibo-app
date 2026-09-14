/**
 * ============================================================================
 *  SELF-REPORTED FILING BRANCH — CLOSED
 * ============================================================================
 *
 *  Whether the CALCULATOR may prepare a real SA100 + SA103S from figures the
 *  subbie typed in, rather than from evidence we parsed.
 *
 *  ⛔ CLOSED since 10 Sep 2026. This is a deliberate product state, not an
 *  unfinished feature: everything behind it works and is signed off.
 *
 *  ----------------------------------------------------------------------------
 *  WHY — finding 13 in docs/document-intake-test-plan.md §9.
 *
 *  `POST /api/prepared-return` has two figure sources. The DASHBOARD posts
 *  `authorizedCase: { leadId }` and the money loads server-side from the
 *  `return_authorisations` snapshot, so an evidence-backed box 20 reaches the
 *  form. The CALCULATOR posted `figures` — the subbie's own estimate — and that
 *  branch:
 *    · required NO documents (nothing in its guard mentioned an upload),
 *    · ran NO second check (those rules live on the authorise path), and
 *    · took NO payment (`isBillingEligible` is never consulted on it).
 *
 *  So it handed over the deliverable priced at £49/£99 (`bandedFeePence`) for
 *  free, built from unexamined self-reported figures. Nobody chose that: paper
 *  post shipped 21–23 Jul 2026 when the calculator was the ONLY route to a
 *  return, and the document pipeline only began running unattended on
 *  9–10 Sep 2026. The calculator branch was never revisited beside it.
 *
 *  Production evidence at the time of closing: the path had been traversed
 *  exactly ONCE ever (`return_declarations`, source `plumber-tax-calculator`,
 *  31 Jul 2026 — no statements, never authorised), against two dashboard
 *  declarations that both authorised and both had statements.
 *  ----------------------------------------------------------------------------
 *
 *  WHAT CLOSING IT DOES:
 *   - the file-help screen offers "send us your statements" instead of
 *     "prepare my return", routing into the document journey;
 *   - `clampStep` floors a stale `?step=declaration` / `?step=prepare_return`
 *     to `file_help`, so the branch is unreachable by URL too.
 *
 *  WHAT IT DOES NOT DO — deliberately:
 *   - the `declaration` and `prepare_return` steps STAY in the code. They are
 *     Aaron's signed-off work (24 Jul 2026) and the dashboard path does not use
 *     them, so re-opening is this one line rather than a rebuild.
 *   - `/api/prepared-return` still ACCEPTS `figures` mode. The UI no longer
 *     offers it, but it remains reachable by curl. Removing that mode depends
 *     on the product answer below, so it is flagged rather than pre-empted.
 *
 *  ⚠️ BEFORE RE-OPENING THIS, read finding 7 as well as 13 — they pull in
 *  opposite directions. The obvious fix for 7 (nudge people toward "Edit my
 *  numbers" so the filing branch lights up) is exactly what widens 13.
 *
 *  THE OPEN QUESTION IS PRODUCT, NOT CODE: does Quibo offer a document-free,
 *  self-reported return at all? If yes it needs a price and a second check
 *  before this flips back. If no, this stays false and the branch can
 *  eventually be deleted.
 */

/**
 * Code-only, client-safe. NOT env-driven, unlike `PAPER_POST_FLOW_ENABLED` in
 * config/paper-post.ts: that one reads the Worker runtime through `readEnv` and
 * so cannot be imported into the browser bundle, whereas this is consumed by the
 * client calculator and by the pure `clampStep`. It is also not a per-environment
 * decision — a free route to the paid deliverable is wrong in staging too.
 */
export const SELF_REPORTED_FILING_OPEN = false;
