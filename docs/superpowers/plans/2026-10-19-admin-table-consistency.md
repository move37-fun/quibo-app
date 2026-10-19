# Admin table consistency implementation plan

**Goal:** Match the Leads table's uppercase muted headers, sort indicators and keyboard-operable column controls across admin tables.

**Architecture:** Share header rendering, a stable client sorting hook, and explicit server sort state for paginated lists. Preserve existing data access, mutation controls, document grouping/source indices, and default history order. Never present a local page sort as a global sort.

**User-approved scope:** Users sorting and a review of all existing admin data tables. Use the existing Leads pattern and shadcn Base UI primitives with semantic tokens.

- [x] Extract shared header label/head/header components from Leads; add stable null-last client sorting and focused tests.
- [x] Apply sorting to Users (name, email, role, joined) and recent leads; preserve access guards and the recent-five subset.
- [x] Add document column sorting through the existing local/server sort paths; preserve pagination/filter behavior and source indices.
- [x] Standardize review tables, including the raw Answers table, with sorting on meaningful read-only fields.
- [x] Standardize AI case/report tables; supported sort columns must order the complete server result before pagination.
- [x] Verify affected tests, TypeScript and formatting; inspect desktop/mobile screenshots with synthetic records and remove temporary previews.

## Validation

- 69 focused tests passed across 19 files, including merchant-group review and source-link checks.
- Full suite: 6,271 passed, 44 skipped, one pre-existing CategoryCardGroup failure (the same baseline failure recorded when the worktree was created).
- Final TypeScript, Biome and production build passed.
- Desktop/mobile synthetic browser checks passed for Users, record lists, documents, transaction/field review, recent leads and merchant groups. Real Users/Leads sorting and both sorted AI list APIs passed smoke checks.
- Live Documents smoke check is blocked by its existing data-loading error; document-header sorting passed synthetic browser and server-navigation tests.
- Temporary preview routes were removed; screenshot artifacts are private under `.superpowers/browser-testing/`.
