# American English for code Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every identifier, filename, route path, env var and database object in
quibo-app American English, leave all prose and customer copy British, and add a mechanical
guard so the rule cannot rot.

**Architecture:** Three shippable PRs. PR1 changes the two rule files only. PR2 renames code
with no database involvement, behind a new guard script that starts red and ends green. PR3
renames the two database tables using expand-then-contract, because production auto-migrates
and then deploys with no approval gate. A fourth, later PR contracts.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest, Biome, Supabase
Postgres, Cloudflare Workers via OpenNext. Node 24.15.0 (`.nvmrc`).

**Spec:** `docs/superpowers/specs/2026-09-14-american-english-code-design.md`

## Global Constraints

- **Prose stays British.** quibo-app declares British for prose, and that override is
  legitimate under the new global rule. Do not respell comments, docs, UI copy or commit
  message prose. Only names change.
- **A comment that NAMES a renamed symbol or route follows the rename.** That is not a
  dialect change, it is keeping a reference accurate.
- **No em dashes.** `npm run check:no-em-dash` fails the build and is its own CI step.
  Applies to commit messages and PR bodies too.
- **Never respell a name we do not own:** the `authorization` HTTP header, `unauthorized`
  as a wire-level error code, Biome's `organizeImports`, `next/image`'s `unoptimized`,
  OAuth's `authorization-code` grant, npm package names, anything quoted from a third party.
- **Frozen, do not touch:** `config/consent-statements.ts` (`WEB_CONSENT_STATEMENT.text` is
  version-keyed to stored lead rows), `config/hmrc-boxes.ts` (label wording pinned by
  `config/hmrc-boxes.test.ts`), trade prose in Supabase, and the `admin_audit_log.action`
  vocabulary (`categorise_proposed`, `categorise_overridden`).
- ⛔ **Rename the BINDING, never the wire value it compares against.** A British string
  literal is data, not a name: it may be a third-party status, a stored column value, or a
  spelling we deliberately tolerate. The guard ignores string literals for exactly this
  reason, so it will never push you to change one. A `sed` will.
  - The case that proves it: `lib/admin/status.ts:79` is
    `const CANCELLED = new Set(["canceled", "cancelled", "void", "revoked", "dead"]);`.
    It holds **both** spellings on purpose: `"canceled"` is Stripe's own status string, and
    `"cancelled"` is the second spelling we tolerate alongside it. The constant NAME
    `CANCELLED` is ours and is renamed. **Neither string may be touched**, and a blind
    `cancelled` to `canceled` replace collapses the Set to a duplicate member, silently
    dropping a tolerated status with no error anywhere. Hand-edit this one.
- ⛔ **String-literal VALUES stay as they are, British included. Names around them go
  American.** This is the line, and it is drawn where it is for one reason: **the guard
  cannot see inside strings, and must not learn to.** Its entire prose-safety rests on
  masking string contents, so any rule about the spelling of a string's value is
  unenforceable from the day it is written, and an unenforceable spelling rule is precisely
  what produced the backwards rename task this whole refactor exists to kill. Concretely,
  these stay British and are NOT defects:
  - in-memory discriminants: `kind: "awaiting_categorisation"`, `"check_and_authorise"`,
    `"not_categorised"`
  - our own HTTP error codes: `{ error: "already_authorised" }`, `"already_categorised"`
  - the frozen audit vocabulary and the `lib/admin/status.ts` Set, as already stated
  ⚠️ An earlier draft of Task 3's Interfaces block promised to rename the discriminants. No
  step ever implemented it, and this rule supersedes that promise. Do not "finish the job".
- ⚠️ **A request-body KEY is a name, not a value, so it does go American, but it crosses a
  network boundary and needs the same expand/contract care as a route path.** A browser tab
  loaded before the deploy posts the old key to the new handler. Accept both spellings for
  one release and drop the old one in the contract release with the route shims.
- **Never commit to `develop` or `main`.** A PreToolUse hook blocks it. Branch, then PR.
- **Work in the worktree** at `.claude/worktrees/american-english-code`, branch
  `refactor/american-english-code`. Use `/usr/bin/git -C <abs path>`; the RTK hook otherwise
  rewrites `git` and the worktree guard refuses it. Run `npm ci` in the worktree before any
  build, or `next build` fails.
- ⛔ **`rg` is NOT ripgrep in this environment.** It resolves to a shell function that ends up
  running BSD `grep`, which rejects `--glob` and exits 0 while matching nothing. Every bulk
  replace therefore enumerates files with `/usr/bin/git ls-files -- <pathspecs>` filtered by
  extension, which is deterministic, respects `.gitignore`, and cannot wander into
  `docs/`, `.superpowers/`, `supabase/migrations/` or a nested worktree because none of them
  are in the pathspec list. Do not reintroduce `rg` into a command in this plan.
- ⚠️ **The code lives in more places than the obvious six.** Besides `app/ components/ config/
  lib/ emails/ scripts/`, this repo has top-level `test/` (49 files), `e2e/` (3), `hooks/` (2)
  and `worker/` (3). The first pathspec list and the guard's own `ROOTS` both omitted all four,
  so a rename could break something in `test/` while the guard reported clean. The pathspecs
  now include them and the guard's `ROOTS` must match. `hmrc-sandbox-test/` stays excluded: it
  is a standalone project that the app does not import, and CLAUDE.md says not to touch it.
- **Run `npm ci` in the worktree before any typecheck, test or build.** It is not installed
  there. Node is already correct at 24.15.0, matching `.nvmrc`; if `node -v` ever disagrees,
  stop, because a failed install leaves a stale `node_modules` and the checks then pass
  against the OLD dependency versions.
- **Pre-PR gauntlet:** `npm test`, `npm run typecheck`, `npm run build`,
  `npm run check:no-em-dash`. Add `npm run preview` for PR3, which the Cloudflare runtime
  sees.

---

## File Structure

**Created:**
- `scripts/check-american-identifiers.mjs`: the guard. Reads declarations, import paths
  and filenames only, never comments or string literals, so British prose passes.
- `supabase/migrations/20260914120000_american_english_tables.sql`: expand.
- `supabase/migrations/<later>_american_english_tables_contract.sql`: contract, PR5.
- `app/api/dashboard/authorise/route.ts`: becomes a compatibility shim (PR2).
- `app/api/admin/bank-statements/[batchId]/categorise/route.ts`: becomes a shim (PR2).

**Modified:**
- `~/.claude/CLAUDE.md` Communication section, and the Behavioral rules line.
- `CLAUDE.md` Naming section.
- 19 non-test source files renamed, plus their `.test` siblings.
- `wrangler.jsonc` lines 325 and the staging equivalent (`EXPENSE_CATEGORISE_ENABLED`).
- `scripts/read-signup-batch.mts` (reads both renamed tables).
- `package.json` scripts, `.github/workflows/ci.yml`.

---

## Task 1: The rule

**Files:**
- Modify: `~/.claude/CLAUDE.md` (Communication section; Behavioral rules bullet)
- Modify: `CLAUDE.md` (Naming section, first bullet and its two sub-bullets)

**Interfaces:**
- Consumes: nothing.
- Produces: the written rule every later task cites. No code symbols.

This task ships alone as PR1, because the convention decision should stay reviewable
without a rename diff on top of it. The global file lives in the separate `~/.claude` git
repo and is committed there, not in quibo-app.

- [ ] **Step 1: Replace the two spelling bullets in `~/.claude/CLAUDE.md`**

Find the Communication section. Replace the `- **American English**, ...` bullet and the
`- **Never respell a name to satisfy that rule.** ...` bullet with:

```markdown
- **American English by default, in every one of those places** plus docs, PR titles and
  bodies, and task notes. The families that actually bite in these repos: `-ize`/`-ization`
  over `-ise`/`-isation`, `-or` over `-our` (`color`, `behavior`, `favor`), single-`l`
  inflections (`canceled`, `labeled`, `modeling`, but `cancellation` keeps both `l`s in
  American English too), and `analyze` / `license` as both noun and verb / `center` /
  `judgment`.
- **A local `CLAUDE.md` may override that default for PROSE ONLY.** A repo that declares
  another dialect governs what a reader sees: UI copy, docs, comments, commit messages, PR
  bodies. Follow it there without arguing.
- ⛔ **Code is American English in EVERY repo, unconditionally. This is the one rule a
  local `CLAUDE.md` cannot override.** Function, variable, type and component names,
  filenames, route paths, config keys, env var names, database tables and columns, JSON
  keys, CSS. The platform itself is American (`color`, `onchange`, `initialize`), so a repo
  that spells its own identifiers differently ends up with a split symbol table, which is
  the exact confusion a spelling convention exists to prevent. A repo whose prose is
  British still writes `normalizeAmount`.
- **Never respell a name we don't own**, in either direction. Identifiers, API surfaces,
  filenames, config keys, package names and quoted material keep whatever spelling their
  source uses: the `authorization` HTTP header, `unauthorized` as a wire-level error code,
  Biome's `organizeImports`, `next/image`'s `unoptimized`, OAuth's `authorization-code`
  grant, a third-party `colour` prop, or a `cancelled` inside someone else's quote.
- **A dialect correction to existing code is one pass over the whole repo**, never
  piecemeal and never folded into a feature PR. If a repo's code is in the wrong dialect,
  that is one scheduled refactor with a guard script at the end of it, not a standing
  invitation to rename things in passing.
```

- [ ] **Step 2: Point the precedence line at the exception**

In the Behavioral rules bullet, the sentence `A repo's own `.claude/rules/` or `CLAUDE.md`
takes precedence on conflict.` becomes:

```markdown
  A repo's own `.claude/rules/` or `CLAUDE.md` takes precedence on conflict, with one
  documented exception: code spelling (see Communication), which no repo overrides.
```

- [ ] **Step 3: Verify no em dashes were introduced**

Run: `grep -c '—' ~/.claude/CLAUDE.md`
Expected: the count must not be higher than before the edit. The file already contains
some; you are adding none.

- [ ] **Step 4: Commit the global file in its own repo**

```bash
/usr/bin/git -C ~/.claude add CLAUDE.md
/usr/bin/git -C ~/.claude commit -m "docs: code is American English in every repo, prose follows the local rule"
```

- [ ] **Step 5: Rewrite quibo-app's Naming section**

In `CLAUDE.md`, replace the first Naming bullet and BOTH its sub-bullets with:

```markdown
- **Spelling: British English for PROSE, American English for CODE.** Copy, comments,
  commits, PR titles and bodies and docs are British: `organise`/`categorise`/`normalise`,
  `-our` (`behaviour`, `colour`), `analyse`, `licence` (noun) / `license` (verb),
  `cancelled`. The audience is UK subcontractors, so the words a subbie reads are British.
  **Identifiers are American, always**: `normalizeAmount`, `categorizeGroups`,
  `summarizeProposals`, `authorization-store.ts`, `categorize_proposals`. That half is not
  ours to vary: `~/.claude/CLAUDE.md` makes code spelling the one rule a repo cannot
  override, because a split symbol table is the confusion the convention exists to prevent.
  ⚠️ **A comment that NAMES a symbol follows the symbol**, American; the English around it
  stays British.
  - ⚠️ **Never respell a name we don't own.** External identifiers keep their source
    spelling: the `authorization` HTTP header, `unauthorized` as a wire-level error code,
    Biome's `organizeImports`, `next/image`'s `unoptimized`, OAuth's `authorization-code`
    grant, npm package names, and anything quoted from a third party.
  - ⚠️ **`admin_audit_log.action` is a FROZEN wire vocabulary**, so `categorise_proposed`
    and `categorise_overridden` keep their British spelling for ever. The table carries a
    `BEFORE DELETE OR UPDATE` append-only trigger and is retained under Art. 17(3)(b), so
    historical rows physically cannot be rewritten; renaming the vocabulary would force
    every reader to accept both spellings for ever. We do not own the past. New actions are
    American.
```

⚠️ **Do NOT add a bullet claiming `check:american-identifiers` enforces this.** The script
does not exist until Task 2 and is not a CI step until Task 8, and PR1 ships alone, so such
a bullet would put a false enforcement claim on `develop` for as long as the refactor takes.
CLAUDE.md must be true at every commit. Task 8 adds that bullet in the same commit that
makes it true.

Note the deleted sub-bullet: the "Known legacy, don't fix it piecemeal" entry naming
`normalizeDisplayName`, `normalizeAvatarUrl` and `normalizeE164` is **removed**. Those three
were always correct and are now simply the house style. Leaving the bullet would read as
permission to write `normalise*` again.

- [ ] **Step 6: Add the corrections-log entry**

Append to the Corrections and gotchas list in `CLAUDE.md`:

```markdown
- **Renaming an identifier to match this repo's British prose**: the repo rule used to say
  British "everywhere we author prose or names", which generated a standing task to rename
  three correct `normalize*` helpers backwards. Code spelling is American in every repo and
  a local rule cannot override it, so a British identifier is the bug and the American one
  is never "inconsistent with our style". **Do instead:** leave `normalize*` alone; if you
  find a British identifier, `npm run check:american-identifiers` should already be failing.
```

- [ ] **Step 7: Verify and commit**

```bash
npm run check:no-em-dash
/usr/bin/git -C <worktree> add CLAUDE.md
/usr/bin/git -C <worktree> commit -m "docs: British prose, American identifiers"
```

Expected: `check:no-em-dash` passes.

- [ ] **Step 8: Open PR1**

Title: `docs: British prose, American identifiers`. Into `develop`.

---

## Task 2: The guard, failing

**Files:**
- Create: `scripts/check-american-identifiers.mjs`
- Modify: `package.json` (scripts)

**Interfaces:**
- Consumes: nothing.
- Produces: `npm run check:american-identifiers`, exit 0 clean / exit 1 with a file:line
  list. Tasks 3 to 7 drive its failure count to zero. Task 8 wires it into CI.

This is the failing test for the whole refactor. It must be red at the end of this task.
Do NOT add it to CI yet, or `develop` goes red for the length of the refactor.

- [ ] **Step 1: Write the guard**

Create `scripts/check-american-identifiers.mjs`:

```js
#!/usr/bin/env node
/**
 * Fails if a British-spelled name appears in code we own.
 *
 * Scope is deliberately narrow, and mirrors check-no-em-dash.mjs: this reads
 * DECLARATIONS, IMPORT PATHS and FILENAMES only. Comments, JSX text and string
 * literals are stripped first, because this repo's prose is British on purpose
 * and only names are American. `admin_audit_log.action` values survive for the
 * same reason: they are string literals, and that vocabulary is frozen.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOTS = ["app", "components", "config", "lib", "emails", "scripts"];
const EXTRA = ["middleware.ts"];
const EXTS = [".ts", ".tsx", ".mts", ".mjs"];

// British forms that are wrong in a NAME. Chosen to avoid false positives:
// "analysis" is correct in both, so only the verb "analyse" is listed, and
// "enrolled"/"fulfilled" are correct in both, so neither stem appears.
const BRITISH = [
  "normalis", "categoris", "organis", "initialis", "serialis", "authoris",
  "sanitis", "summaris", "recognis", "analyse", "colour", "behaviour",
  "favour", "licence", "centre", "defence", "programme", "cancelled",
  "cancelling", "labelled", "labelling", "modelling", "travelling",
];
const BRITISH_RE = new RegExp(BRITISH.join("|"), "i");

// Names we do not own. Substring match against the offending name.
const ALLOW = ["organizeImports", "unoptimized", "authorization-code"];

/** Remove block comments, line comments and string/template literals. */
function stripNonCode(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");
}

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (EXTS.some((e) => entry.endsWith(e))) yield full;
  }
}

const failures = [];
const files = [...ROOTS.flatMap((r) => [...walk(r)]), ...EXTRA];

for (const file of files) {
  const rel = relative(process.cwd(), file);

  // 1. The path itself.
  if (BRITISH_RE.test(rel) && !ALLOW.some((a) => rel.includes(a))) {
    failures.push(`${rel}:0  filename`);
  }

  const raw = readFileSync(file, "utf8");

  // 2. Import paths, read from the RAW source because they live in strings.
  for (const m of raw.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
    if (BRITISH_RE.test(m[1]) && !ALLOW.some((a) => m[1].includes(a))) {
      const line = raw.slice(0, m.index).split("\n").length;
      failures.push(`${rel}:${line}  import ${m[1]}`);
    }
  }

  // 3. Declarations, read from code with comments and strings stripped.
  const code = stripNonCode(raw);
  const decl =
    /\b(?:function|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g;
  for (const m of code.matchAll(decl)) {
    if (BRITISH_RE.test(m[1]) && !ALLOW.some((a) => m[1].includes(a))) {
      const line = code.slice(0, m.index).split("\n").length;
      failures.push(`${rel}:${line}  declares ${m[1]}`);
    }
  }
}

if (failures.length > 0) {
  console.error(
    `check:american-identifiers found ${failures.length} British name(s).\n` +
      "Prose stays British; names do not. See CLAUDE.md, Naming.\n",
  );
  for (const f of failures) console.error("  " + f);
  process.exit(1);
}
console.log(`check:american-identifiers: clean (${files.length} files).`);
```

- [ ] **Step 2: Add the npm script**

In `package.json` `scripts`, next to `check:no-em-dash`:

```json
"check:american-identifiers": "node scripts/check-american-identifiers.mjs",
```

- [ ] **Step 3: Run it to verify it FAILS**

Run: `npm run check:american-identifiers`
Expected: exit 1, roughly 100 to 130 findings, listing `lib/expense-categorise/...`,
`components/dashboard/AuthorisationFlow.tsx`, `declares categoriseGroups` and similar.

If it reports a **prose** line (a comment or copy string), the stripper is wrong. Fix the
stripper before continuing; a guard that flags prose will be disabled by the next person.

- [ ] **Step 4: Commit the red guard**

```bash
/usr/bin/git -C <worktree> add scripts/check-american-identifiers.mjs package.json
/usr/bin/git -C <worktree> commit -m "chore: add the American identifier guard, currently red"
```

---

## Task 3: Rename unambiguous symbols and module files

**Files:**
- Modify: every file importing the symbols below (roughly 233 non-test plus tests)
- Rename: the 19 non-test files listed in File Structure, plus their `.test` siblings

**Interfaces:**
- Consumes: the guard from Task 2.
- Produces: the American names every later task imports. Exact mapping:
  `normaliseEntries`→`normalizeEntries`, `normaliseNarrative`→`normalizeNarrative`,
  `normaliseNino`→`normalizeNino`, `normalisePostcode`→`normalizePostcode`,
  `normaliseTaxYear`→`normalizeTaxYear`, `sanitiseFilename`→`sanitizeFilename`,
  `summariseBatchParse`→`summarizeBatchParse`, `summariseFiles`→`summarizeFiles`,
  `summariseParsedFiles`→`summarizeParsedFiles`, `summariseProposals`→`summarizeProposals`,
  `mockSummarise`→`mockSummarize`, `categoriseGroups`→`categorizeGroups`,
  `categoriseDisabledReason`→`categorizeDisabledReason`,
  `categoriseDisabledReasonForBatch`→`categorizeDisabledReasonForBatch`,
  `buildCategorisePrompt`→`buildCategorizePrompt`,
  `buildCategoriseReview`→`buildCategorizeReview`, `runCategorise`→`runCategorize`,
  `sendGroupsForCategorise`→`sendGroupsForCategorize`,
  `CATEGORISE_LEAK_MARKERS`→`CATEGORIZE_LEAK_MARKERS`,
  `CATEGORISE_MODEL`→`CATEGORIZE_MODEL`,
  `CATEGORISE_RESPONSE_SCHEMA`→`CATEGORIZE_RESPONSE_SCHEMA`,
  `CategoriseButton`→`CategorizeButton`, `CategoriseInput`→`CategorizeInput`,
  `CategoriseRefusalCode`→`CategorizeRefusalCode`, `CategoriseReport`→`CategorizeReport`,
  `CategoriseResult`→`CategorizeResult`, `CategoriseReview`→`CategorizeReview`,
  `CategoriseReviewTable`→`CategorizeReviewTable`, `CategoriseState`→`CategorizeState`,
  `CategoriseTransportResult`→`CategorizeTransportResult`,
  `AuthorisationFlow`→`AuthorizationFlow`, `AuthorisationStore`→`AuthorizationStore`,
  `AuthorisationSummary`→`AuthorizationSummary`, `AuthorisedFigures`→`AuthorizedFigures`,
  `AuthoriseOutcome`→`AuthorizeOutcome`, `SaveAuthorisationInput`→`SaveAuthorizationInput`,
  `MemoryAuthorisationStore`→`MemoryAuthorizationStore`,
  `SupabaseAuthorisationStore`→`SupabaseAuthorizationStore`,
  `getAuthorisationStore`→`getAuthorizationStore`, `saveAuthorisation`→`saveAuthorization`,
  `toAuthorisedFigures`→`toAuthorizedFigures`, `isAuthorised`→`isAuthorized`,
  `alreadyAuthorised`→`alreadyAuthorized`, `alreadyCategorised`→`alreadyCategorized`,
  `notCategorised`→`notCategorized`, `attemptAuthorise`→`attemptAuthorize`,
  `stubAuthorise`→`stubAuthorize`, `authorisedLeadId`→`authorizedLeadId`,
  `authorisedRequest`→`authorizedRequest`, `rawAuthorised`→`rawAuthorized`,
  `signedInWithAuthorisation`→`signedInWithAuthorization`,
  `categoriseButton`→`categorizeButton`

Every name above is unambiguous: it cannot occur as ordinary English, so a
word-boundary replace is safe and correctly updates comments that name the symbol.
The six ambiguous bare words are Task 4.

**Not in this task:** `EXPENSE_CATEGORISE_ENABLED` (Task 5, because the env var key must
move with `wrangler.jsonc`), and the two route directories (Task 6, because they are URLs).

- [ ] **Step 1: Rename the module files with `git mv`**

Run each, from the worktree root, `.test` sibling included:

```bash
/usr/bin/git mv lib/expense-categorise lib/expense-categorize
/usr/bin/git mv lib/categorise-review lib/categorize-review
/usr/bin/git mv components/categorise-review components/categorize-review
/usr/bin/git mv components/categorize-review/CategoriseReviewTable.tsx components/categorize-review/CategorizeReviewTable.tsx
/usr/bin/git mv components/categorize-review/CategoriseReviewTable.test.tsx components/categorize-review/CategorizeReviewTable.test.tsx
/usr/bin/git mv lib/expense-categorize/categorise.ts lib/expense-categorize/categorize.ts
/usr/bin/git mv lib/expense-categorize/categorise.test.ts lib/expense-categorize/categorize.test.ts
/usr/bin/git mv lib/anthropic/categorise-groups.ts lib/anthropic/categorize-groups.ts
/usr/bin/git mv lib/anthropic/categorise-groups.test.ts lib/anthropic/categorize-groups.test.ts
/usr/bin/git mv lib/recompute/authorisation-store.ts lib/recompute/authorization-store.ts
/usr/bin/git mv lib/recompute/authorisation-store.test.ts lib/recompute/authorization-store.test.ts
/usr/bin/git mv components/admin/CategoriseButton.tsx components/admin/CategorizeButton.tsx
/usr/bin/git mv components/admin/CategoriseButton.test.tsx components/admin/CategorizeButton.test.tsx
/usr/bin/git mv components/dashboard/AuthorisationFlow.tsx components/dashboard/AuthorizationFlow.tsx
/usr/bin/git mv components/dashboard/AuthorisationFlow.test.tsx components/dashboard/AuthorizationFlow.test.tsx
/usr/bin/git mv components/dashboard/AuthorisationSummary.tsx components/dashboard/AuthorizationSummary.tsx
/usr/bin/git mv components/dashboard/AuthorisationSummary.test.tsx components/dashboard/AuthorizationSummary.test.tsx
```

`config/expense-categorise.ts` is deliberately NOT moved here; it moves in Task 5 with its
env var.

- [ ] **Step 2: Replace the symbol names repo-wide**

The list is long and order matters: replace longer names before their prefixes, so
`CategoriseReviewTable` is rewritten before `CategoriseReview`. Run from the worktree root:

```bash
/usr/bin/git ls-files -- app components config lib emails scripts test e2e hooks worker middleware.ts wrangler.jsonc CLAUDE.md .claude/rules \
  | grep -E '\.(ts|tsx|mts|mjs|jsonc|md|sql)$' \
  | xargs sed -i '' \
    -e 's/CategoriseReviewTable/CategorizeReviewTable/g' \
    -e 's/CategoriseTransportResult/CategorizeTransportResult/g' \
    -e 's/CategoriseRefusalCode/CategorizeRefusalCode/g' \
    -e 's/CategoriseReview/CategorizeReview/g' \
    -e 's/CategoriseReport/CategorizeReport/g' \
    -e 's/CategoriseResult/CategorizeResult/g' \
    -e 's/CategoriseButton/CategorizeButton/g' \
    -e 's/CategoriseInput/CategorizeInput/g' \
    -e 's/CategoriseState/CategorizeState/g' \
    -e 's/CATEGORISE_RESPONSE_SCHEMA/CATEGORIZE_RESPONSE_SCHEMA/g' \
    -e 's/CATEGORISE_LEAK_MARKERS/CATEGORIZE_LEAK_MARKERS/g' \
    -e 's/CATEGORISE_MODEL/CATEGORIZE_MODEL/g' \
    -e 's/categoriseDisabledReasonForBatch/categorizeDisabledReasonForBatch/g' \
    -e 's/categoriseDisabledReason/categorizeDisabledReason/g' \
    -e 's/sendGroupsForCategorise/sendGroupsForCategorize/g' \
    -e 's/buildCategorisePrompt/buildCategorizePrompt/g' \
    -e 's/buildCategoriseReview/buildCategorizeReview/g' \
    -e 's/categoriseGroups/categorizeGroups/g' \
    -e 's/categoriseButton/categorizeButton/g' \
    -e 's/alreadyCategorised/alreadyCategorized/g' \
    -e 's/notCategorised/notCategorized/g' \
    -e 's/runCategorise/runCategorize/g' \
    -e 's/SupabaseAuthorisationStore/SupabaseAuthorizationStore/g' \
    -e 's/MemoryAuthorisationStore/MemoryAuthorizationStore/g' \
    -e 's/signedInWithAuthorisation/signedInWithAuthorization/g' \
    -e 's/SaveAuthorisationInput/SaveAuthorizationInput/g' \
    -e 's/getAuthorisationStore/getAuthorizationStore/g' \
    -e 's/AuthorisationSummary/AuthorizationSummary/g' \
    -e 's/AuthorisationStore/AuthorizationStore/g' \
    -e 's/AuthorisationFlow/AuthorizationFlow/g' \
    -e 's/saveAuthorisation/saveAuthorization/g' \
    -e 's/toAuthorisedFigures/toAuthorizedFigures/g' \
    -e 's/AuthorisedFigures/AuthorizedFigures/g' \
    -e 's/AuthoriseOutcome/AuthorizeOutcome/g' \
    -e 's/authorisedLeadId/authorizedLeadId/g' \
    -e 's/authorisedRequest/authorizedRequest/g' \
    -e 's/alreadyAuthorised/alreadyAuthorized/g' \
    -e 's/attemptAuthorise/attemptAuthorize/g' \
    -e 's/rawAuthorised/rawAuthorized/g' \
    -e 's/stubAuthorise/stubAuthorize/g' \
    -e 's/isAuthorised/isAuthorized/g' \
    -e 's/summariseParsedFiles/summarizeParsedFiles/g' \
    -e 's/summariseBatchParse/summarizeBatchParse/g' \
    -e 's/summariseProposals/summarizeProposals/g' \
    -e 's/summariseFiles/summarizeFiles/g' \
    -e 's/mockSummarise/mockSummarize/g' \
    -e 's/normaliseNarrative/normalizeNarrative/g' \
    -e 's/normalisePostcode/normalizePostcode/g' \
    -e 's/normaliseTaxYear/normalizeTaxYear/g' \
    -e 's/normaliseEntries/normalizeEntries/g' \
    -e 's/normaliseNino/normalizeNino/g' \
    -e 's/sanitiseFilename/sanitizeFilename/g'
```

This is macOS `sed`, hence `-i ''`.

- [ ] **Step 3: Fix the import paths the file renames broke**

```bash
/usr/bin/git ls-files -- app components config lib emails scripts test e2e hooks worker middleware.ts wrangler.jsonc CLAUDE.md .claude/rules \
  | grep -E '\.(ts|tsx|mts|mjs|jsonc|md|sql)$' \
  | xargs sed -i '' \
    -e 's#lib/expense-categorise#lib/expense-categorize#g' \
    -e 's#categorise-review#categorize-review#g' \
    -e 's#categorise-groups#categorize-groups#g' \
    -e 's#authorisation-store#authorization-store#g'
```

⚠️ Two things are deliberately absent from that list, and adding either breaks this task.

**`config/expense-categorise` keeps its spelling here.** The pattern is `lib/expense-categorise`,
qualified on purpose: an unqualified `expense-categorise` also rewrites the 10
`@/config/expense-categorise` import specifiers, while `config/expense-categorise.ts` still
exists under its old name because it moves in Task 5 with its environment variable. That
would leave typecheck broken across two whole tasks.

**URL strings belong to Task 6.** Do not add `s#/categorise"#/categorize"#g`. The admin
route directory is still at `/categorise` until Task 6 moves it, so rewriting the fetch URL
now points the admin client at a path that does not exist and fails its own URL assertion.

- [ ] **Step 4: Run typecheck**

Run: `npm run typecheck`
Expected: PASS, cleanly. There is no acceptable residual error: Step 3 deliberately leaves
`config/expense-categorise` alone, so nothing in this task can break that import.

If it reports errors in unrelated files, check that the parent checkout is not behind
`develop`'s `package.json`; a stale worktree install produces false typecheck errors. Run
`npm ci` in the worktree.

- [ ] **Step 5: Run the tests**

Run: `npm test -- --reporter=json --outputFile=/tmp/vitest.json` then confirm
`numFailedTestSuites` is 0.
Expected: 0 failed suites, 0 failed tests. Do not trust the printed pass count alone: a
suite that crashes on import registers zero tests and still looks green.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git -C <worktree> add -A
/usr/bin/git -C <worktree> commit -m "refactor: American identifiers for the categorize, authorize, summarize and normalize helpers"
```

---

## Task 4: Rename the six ambiguous bare locals

**Files:**
- Modify: `app/dashboard/return/page.tsx:66`
- Modify: `app/api/prepared-return/route.ts:205`
- Modify: `components/dashboard/AuthorizationFlow.tsx:138`
- Modify: `components/dashboard/AuthorizationFlow.test.tsx:119`
- Modify: `components/admin/CategorizeButton.test.tsx:28`
- Modify: `lib/recompute/expenses.test.ts:566`
- Modify: `app/api/admin/login-link/route.test.ts:95`
- Modify: `lib/dashboard/documents.test.ts:138`
- Modify: `lib/statement-parse/response-schema.test.ts:52,135,287,314`
- Modify: `lib/upload/parse-progress.test.ts:114,125`
- Modify: `lib/admin/status.ts:79` (the `CANCELLED` constant NAME only, see below)
- Modify: `components/admin/ChatThread.tsx:211`, `components/billing/CardMandateForm.tsx:57`,
  `components/calculator/DoneCaseProgress.tsx:14`, `components/upload/ParseProgressList.tsx:66`
  (each declares a local `cancelled`)
- Modify: `components/Calculator.test.tsx:459`,
  `components/calculator/steps/CaptureStep.test.tsx:69`,
  `components/file-help/PrepareReturnForm.test.tsx:62`,
  `components/forms/TextField.test.tsx:38` (each declares a local `labelled`)

**Interfaces:**
- Consumes: Task 3's renames (the file paths above are the post-Task-3 names).
- Produces: nothing exported. All are function-local variables, except `CANCELLED`, which is
  a module-private constant in `lib/admin/status.ts` renamed to `CANCELED`.

⛔ **`lib/admin/status.ts:79` is the one dangerous site in this task.** Rename the constant
`CANCELLED` to `CANCELED` and its references. Do NOT touch the Set's members: `"canceled"`
is Stripe's wire value and `"cancelled"` is a second spelling deliberately tolerated
beside it. Replacing the string collapses the Set to a duplicate and silently drops a status
the admin UI relies on, with no test or type error to catch it.

⚠️ The first nine of these sites came from the guard, not from the original enumeration:
`cancelled`, `CANCELLED` and `labelled` are British forms that the plan's first pass missed
because it searched only the `-ise`/`-isation` families. Re-run
`npm run check:american-identifiers` after finishing and treat any remaining `declares` line
as a site this list still does not know about.

These are separate from Task 3 because the words `authorised`, `categorised` and
`serialised` occur throughout British prose, so a global replace would rewrite comments and
copy. Each site is edited by hand.

- [ ] **Step 1: Rename each local**

- `app/dashboard/return/page.tsx:66` `const authorised` to `const authorized`, and its
  references in that function.
- `app/api/prepared-return/route.ts:205` `let authorised: AuthorizedFigures | null` to
  `let authorized: AuthorizedFigures | null`, and its references.
- `components/dashboard/AuthorizationFlow.tsx:138` `async function authorise(` to
  `async function authorize(`, and its call sites in that file.
- `components/dashboard/AuthorizationFlow.test.tsx:119` `async function authorise()` to
  `authorize()`, and its call sites.
- `components/admin/CategorizeButton.test.tsx:28` `function categoriseButton()` is already
  `categorizeButton` after Task 3. Confirm only.
- `lib/recompute/expenses.test.ts:566` `const categorised` to `const categorized`.
- The seven `const serialised` sites to `const serialized`.

- [ ] **Step 2: Run the guard and read what is left**

Run: `npm run check:american-identifiers`
Expected: still exit 1, but the only remaining findings are
`config/expense-categorise.ts` (Task 5) and the two route directories (Task 6). If anything
else is listed, it was missed above.

- [ ] **Step 3: Typecheck and test**

Run: `npm run typecheck` then `npm test`
Expected: both pass.

- [ ] **Step 4: Commit**

```bash
/usr/bin/git -C <worktree> add -A
/usr/bin/git -C <worktree> commit -m "refactor: American names for the remaining local bindings"
```

---

## Task 5: Rename the environment variable

**Files:**
- Rename: `config/expense-categorise.ts` to `config/expense-categorize.ts`
- Modify: `wrangler.jsonc` (2 occurrences of the var key: production and staging)
- Modify: every importer of `@/config/expense-categorise`

**Interfaces:**
- Consumes: Task 3.
- Produces: `EXPENSE_CATEGORIZE_ENABLED` exported from `@/config/expense-categorize`.

⚠️ **The var key and the `readEnv` string must move in the SAME commit.** `readEnv` returns
undefined for an unset key and the flag is `=== "true"`, so renaming only one side leaves
`EXPENSE_CATEGORIZE_ENABLED` false and **silently turns expense categorisation off in
production**, with no error anywhere. There is no Cloudflare console step: the key is a
non-secret var declared in `wrangler.jsonc`, so the deploy is atomic.

- [ ] **Step 1: Move the file**

```bash
/usr/bin/git mv config/expense-categorise.ts config/expense-categorize.ts
```

- [ ] **Step 2: Rename the symbol, the env key and the importers**

```bash
/usr/bin/git ls-files -- app components config lib emails scripts test e2e hooks worker middleware.ts wrangler.jsonc CLAUDE.md .claude/rules \
  | grep -E '\.(ts|tsx|mts|mjs|jsonc|md|sql)$' \
  | xargs sed -i '' \
    -e 's/EXPENSE_CATEGORISE_ENABLED/EXPENSE_CATEGORIZE_ENABLED/g' \
    -e 's#config/expense-categorise#config/expense-categorize#g'
```

`wrangler.jsonc` is matched by the same command, which is the point.

- [ ] **Step 3: Prove both sides moved**

Run: `rg -n 'EXPENSE_CATEGORI[SZ]E_ENABLED' wrangler.jsonc config/expense-categorize.ts`
Expected: exactly 3 hits, all spelled `CATEGORIZE`: two in `wrangler.jsonc` (production and
staging), one `readEnv("EXPENSE_CATEGORIZE_ENABLED")` in the config file. Zero `CATEGORISE`.

- [ ] **Step 4: Note the local-dev consequence**

Anyone with `EXPENSE_CATEGORISE_ENABLED` in a local `.dev.vars` must rename it there too.
`.dev.vars` is git-ignored, so this cannot be done for them. Say so in the PR body.

- [ ] **Step 5: Typecheck, test, commit**

```bash
npm run typecheck
npm test
/usr/bin/git -C <worktree> add -A
/usr/bin/git -C <worktree> commit -m "refactor: rename the categorize gate and its wrangler var together"
```

---

## Task 6: Rename the two API routes, with shims

**Files:**
- Rename: `app/api/dashboard/authorise/` to `app/api/dashboard/authorize/`
- Rename: `app/api/admin/bank-statements/[batchId]/categorise/` to `.../categorize/`
- Create: `app/api/dashboard/authorise/route.ts` (shim)
- Create: `app/api/admin/bank-statements/[batchId]/categorise/route.ts` (shim)
- Modify: `components/dashboard/AuthorizationFlow.tsx:141` (the fetch URL)
- Modify: `components/admin/CategorizeButton.tsx` (the fetch URL)

**Interfaces:**
- Consumes: Tasks 3 and 5.
- Produces: `POST /api/dashboard/authorize` and
  `POST /api/admin/bank-statements/[batchId]/categorize`, with the British URLs still
  answering until the contract release.

⚠️ **These are public URLs, not identifiers.** `POST /api/dashboard/authorise` is what a
customer's browser calls to authorise their return and trigger the Stripe charge. A tab
loaded before the deploy still posts to the old path, so the old path must keep working for
one release. The shim is why this is not a straight rename.

- [ ] **Step 1: Move both route directories**

```bash
/usr/bin/git mv app/api/dashboard/authorise app/api/dashboard/authorize
/usr/bin/git mv "app/api/admin/bank-statements/[batchId]/categorise" "app/api/admin/bank-statements/[batchId]/categorize"
```

- [ ] **Step 2: Write the customer-facing shim**

Create `app/api/dashboard/authorise/route.ts`:

```ts
/**
 * Compatibility shim. The route is now /api/dashboard/authorize.
 *
 * A customer's tab loaded before the rename deploy still POSTs here to
 * authorise their return, which is the request that also takes the filing fee,
 * so 404ing it would lose a real authorisation. Re-exports the handler rather
 * than redirecting: a 307 would work, but this keeps one implementation and
 * cannot drift.
 *
 * DELETE in the contract release (see
 * docs/superpowers/plans/2026-09-14-american-english-code.md, Task 8).
 */
export { POST } from "../authorize/route";
```

- [ ] **Step 3: Write the admin shim**

Create `app/api/admin/bank-statements/[batchId]/categorise/route.ts`:

```ts
/**
 * Compatibility shim. The route is now .../[batchId]/categorize.
 * Admin-only and short-lived, but kept for symmetry with the customer shim so
 * both disappear in the same contract release.
 *
 * DELETE in the contract release (see
 * docs/superpowers/plans/2026-09-14-american-english-code.md, Task 8).
 */
export { dynamic, POST } from "../categorize/route";
```

Note `dynamic` is re-exported because the original declares `export const dynamic =
"force-dynamic"`; without it the shim would be statically analysed differently from the
route it fronts. The original also does `export type { CategorizeReport }`, which is a
type-only export and needs no re-export for the route to work.

- [ ] **Step 4: Point both clients at the new URLs**

In `components/dashboard/AuthorizationFlow.tsx`, the `fetch("/api/dashboard/authorise"` at
roughly line 141 becomes `fetch("/api/dashboard/authorize"`.

In `components/admin/CategorizeButton.tsx`, the categorise URL it builds becomes
`/categorize`.

- [ ] **Step 5: Update the test that asserts the URL**

`components/dashboard/AuthorizationFlow.test.tsx` asserts
`expect(String(url)).toBe("/api/dashboard/authorise")`. Change the expectation to
`/api/dashboard/authorize`. Do the same in `components/admin/CategorizeButton.test.tsx`
for `/api/admin/bank-statements/b1/categorize`.

- [ ] **Step 6: Add a test proving the old URL still answers**

In `components/dashboard/AuthorizationFlow.test.tsx`, or a new
`app/api/dashboard/authorise/route.test.ts`, assert the shim re-exports a POST handler:

```ts
import { POST as shim } from "@/app/api/dashboard/authorise/route";
import { POST as real } from "@/app/api/dashboard/authorize/route";

it("keeps the old authorise URL answering for tabs loaded before the rename", () => {
  expect(shim).toBe(real);
});
```

- [ ] **Step 7: Run it to verify it fails first**

Delete the shim file, run the test, expect FAIL with a module-not-found error. Restore the
shim, run again, expect PASS. This proves the test is actually load-bearing.

- [ ] **Step 8: Full gauntlet and commit**

```bash
npm test
npm run typecheck
npm run build
npm run check:no-em-dash
npm run check:american-identifiers
```

Expected: all pass. The guard is now GREEN, because the shim paths are the only British
filenames left and they must be allowlisted: add
`"app/api/dashboard/authorise/route.ts"` and
`"app/api/admin/bank-statements/[batchId]/categorise/route.ts"` to the guard's `ALLOW`
list with a comment saying they are temporary shims removed in the contract release.

```bash
/usr/bin/git -C <worktree> add -A
/usr/bin/git -C <worktree> commit -m "refactor: American route paths, with shims for tabs loaded before the deploy"
```

- [ ] **Step 9: Open PR2**

Title: `refactor: American English identifiers, routes and flags`. Body must mention the
`.dev.vars` rename developers need to make locally.

---

## Task 7: Rename the two database tables

**Files:**
- Create: `supabase/migrations/20260914120000_american_english_tables.sql`
- Modify: `lib/recompute/authorization-store.ts` (table name strings)
- Modify: `lib/bank-statements/pipeline.ts` (table name strings)
- Modify: `scripts/read-signup-batch.mts`
- Modify: any other file with the literals `return_authorisations` or
  `categorise_proposals`

**Interfaces:**
- Consumes: Tasks 3 to 6.
- Produces: tables `return_authorizations` and `categorize_proposals`. The column
  `authorised_at` deliberately does NOT change here; see Step 1.

⚠️ Production applies migrations and then deploys, with no approval gate, and
`AUTO_PIPELINE_ENABLED` is live. Between the migration and the new Worker going live, the
previous Worker is still querying the old table names, so the old names must still resolve.
Hence views.

⚠️ **The column rename is deliberately deferred to the contract release.** Renaming
`authorised_at` now would force the compatibility view to enumerate all 20 columns and alias
one of them, and `return_authorisations.seq` is a generated column, so an enumerated
auto-updatable view risks breaking inserts. A `select *` view has neither problem.

- [ ] **Step 1: Write the expand migration**

Create `supabase/migrations/20260914120000_american_english_tables.sql`:

```sql
-- American English table names (see CLAUDE.md, Naming: code is American, prose is British).
--
-- EXPAND half of expand/contract. Production applies migrations and then deploys, so for a
-- short window the PREVIOUS Worker is still selecting from the old names. The two views
-- below keep those queries working until the contract migration drops them.
--
-- Postgres does not rename indexes, constraints or triggers when a table is renamed, so
-- each is renamed explicitly. The append-only triggers still fire for DML routed through
-- the views, because an auto-updatable view rewrites to the base table.
--
-- `return_authorisations.authorised_at` is NOT renamed here, on purpose: a `select *` view
-- stays auto-updatable and side-steps the generated `seq` column. The column moves in the
-- contract migration.

alter table public.categorise_proposals rename to categorize_proposals;
alter table public.return_authorisations rename to return_authorizations;

alter index public.categorise_proposals_pkey rename to categorize_proposals_pkey;
alter index public.categorise_proposals_batch_id_idx rename to categorize_proposals_batch_id_idx;
alter index public.categorise_proposals_lead_id_idx rename to categorize_proposals_lead_id_idx;
alter index public.return_authorisations_pkey rename to return_authorizations_pkey;
alter index public.return_authorisations_lead_id_idx rename to return_authorizations_lead_id_idx;

alter trigger categorise_proposals_append_only on public.categorize_proposals
  rename to categorize_proposals_append_only;
alter trigger return_authorisations_append_only on public.return_authorizations
  rename to return_authorizations_append_only;

alter function public.tg_categorise_proposals_append_only()
  rename to tg_categorize_proposals_append_only;
alter function public.tg_return_authorisations_append_only()
  rename to tg_return_authorizations_append_only;

create view public.categorise_proposals as select * from public.categorize_proposals;
create view public.return_authorisations as select * from public.return_authorizations;

comment on view public.categorise_proposals is
  'TEMPORARY compatibility view for the deploy window of the American-English rename. '
  'Drop in the contract migration.';
comment on view public.return_authorisations is
  'TEMPORARY compatibility view for the deploy window of the American-English rename. '
  'Drop in the contract migration.';
```

- [ ] **Step 2: Switch the code to the new table names**

```bash
/usr/bin/git ls-files -- app components config lib emails scripts test e2e hooks worker middleware.ts wrangler.jsonc CLAUDE.md .claude/rules \
  | grep -E '\.(ts|tsx|mts|mjs|jsonc|md|sql)$' \
  | xargs sed -i '' \
    -e 's/return_authorisations/return_authorizations/g' \
    -e 's/categorise_proposals/categorize_proposals/g'
```

⚠️ Excluding `supabase/migrations` is essential. An applied migration never runs again, and
editing one changes nothing except the repo's record of history.

- [ ] **Step 3: Confirm the audit vocabulary was NOT touched**

Run: `rg -n 'categorise_proposed|categorise_overridden' lib/admin/audit.ts`
Expected: both still present, British, unchanged. If the Step 2 replace caught them, revert
those hunks: they are frozen wire values, and `admin_audit_log` cannot be rewritten.

- [ ] **Step 4: Typecheck, test, build, preview**

```bash
npm run typecheck
npm test
npm run build
npm run preview
```

Expected: all pass. `preview` matters here because these queries run on the Cloudflare
runtime and CI never builds the worker.

- [ ] **Step 5: Do NOT apply the migration to quibo-test by hand**

Let the deploy pipeline apply it. Applying from a feature branch to the shared test project
makes `develop`'s Deploy fail at "Apply database migrations" with orphan history rows.

- [ ] **Step 6: Commit and open PR3**

```bash
/usr/bin/git -C <worktree> add -A
/usr/bin/git -C <worktree> commit -m "refactor: American table names, with compatibility views for the deploy window"
```

Title: `refactor: American English database table names`.

- [ ] **Step 7: Verify on staging after merge**

Confirm on staging that a pipeline step writes a proposal and that the authorisation flow
writes a row. Then re-count on production:

```sql
select count(*) from categorize_proposals;
select count(*) from return_authorizations;
```

Expected: at least 14 and 1 respectively. Re-count rather than trusting those figures; they
were read on 14 September 2026 and go stale.

---

## Task 8: Wire the guard into CI, and file the follow-up

**Files:**
- Modify: `.github/workflows/ci.yml`
- Modify: the Things task

**Interfaces:**
- Consumes: a green `npm run check:american-identifiers`.
- Produces: CI enforcement.

- [ ] **Step 1: Add the CI step**

In `.github/workflows/ci.yml`, alongside the existing `check:no-em-dash` step:

```yaml
      - name: Check American identifiers
        run: npm run check:american-identifiers
```

It must be its own step for the same reason `check:no-em-dash` is: CI runs
typecheck, test and build but no lint step, so folding it into `npm run lint` would gate
nothing.

- [ ] **Step 2: Verify the guard is green**

Run: `npm run check:american-identifiers`
Expected: exit 0, `check:american-identifiers: clean (N files).`

- [ ] **Step 2a: NOW record the enforcement in `CLAUDE.md`**

Task 1 deliberately left this out, because until this commit the claim was false. Add it as
a third sub-bullet under the Naming section's spelling bullet, in THIS commit, so the
statement and the CI step land together:

```markdown
  - ⛔ **`npm run check:american-identifiers` enforces this** and is its own CI step, for
    the same reason `check:no-em-dash` is: CI runs typecheck/test/build but no lint step.
    It reads declarations, import paths and filenames only, so British prose passes.
```

- [ ] **Step 3: Commit**

```bash
/usr/bin/git -C <worktree> add .github/workflows/ci.yml CLAUDE.md
/usr/bin/git -C <worktree> commit -m "ci: enforce American identifiers"
```

- [ ] **Step 4: Rewrite the Things task**

The task `Rename the three normalize* identifiers to British spelling`
(uuid `2YwaezmwqTCVkhX7ChNLvA`, area Quibo) is backwards under the new rule. Retitle it to
`Contract the American-English rename` and replace its note with the contract checklist:

- Drop `app/api/dashboard/authorise/route.ts` and the admin shim, their two test files, and
  remove both paths from the guard's `ALLOW` list.
- Remove `"app/api/dashboard/authorise/**"` from `.claude/rules/recompute.md`'s `paths:`
  frontmatter. It is listed there ONLY so the rule keeps auto-loading for whoever edits or
  deletes the shim; once the shim is gone the glob matches nothing.
- Drop the request-body fallback in `app/api/prepared-return/route.ts`
  (`body.authorizedCase ?? body.authorisedCase`) and the test that covers it, named
  "still reads the snapshot from the OLD authorisedCase body key". It exists for the same
  deploy window as the route shims and must not outlive them: left in place it quietly
  keeps a British key alive on a live wire contract, which is the sort of thing that is
  still there in two years.
- Rename the `categorised` key on the `GET /api/upload/parse-status` response body
  (`ParseProgress.categorised`, `lib/upload/parse-progress.ts`) to `categorized`, and the
  reads of it in `components/upload/ParseProgressList.tsx` in the same release. It was left
  British deliberately, for the same reason as the `authorisedCase` request key: it is a
  response field a browser tab already open across the deploy would stop finding, and the
  progress list would then never advance. Unlike the request key this one cannot take a
  read-side fallback, because the server is the writer, so it must flip on both sides at
  once.
- Write the contract migration: `drop view public.categorise_proposals;`,
  `drop view public.return_authorisations;`, then
  `alter table public.return_authorizations rename column authorised_at to authorized_at;`
  and switch the code's `authorised_at` string to `authorized_at` in the same release.
- Update the two append-only trigger messages, which are correctly untouched today because
  they are string VALUES: `tg_return_authorizations_append_only` still raises
  `'return_authorisations is append-only (attempted %)'` and
  `tg_categorize_proposals_append_only` still raises `'categorise_proposals is append-only'`.
  Each now names the compatibility VIEW rather than the table, so after the contract drops
  those views the message points at something that does not exist.
- Ship no earlier than one release after PR3, so no Worker revision still using the old
  names is live.

Note the three `normalize*` helpers need no work at all; they were always correct.

- [ ] **Step 5: Open PR4**

Title: `ci: enforce American identifiers`. This can ride with PR3 if PR3 has not merged.

---

## Self-Review

**Spec coverage.** Rule change, Task 1. Identifier flip, Tasks 3 and 4. Database rename,
Task 7. Frozen audit vocabulary, Task 7 Step 3 and Task 1 Step 5. Frozen consent and HMRC
files, Global Constraints, and untouched by every replace because none of the sed patterns
match their content. Phase 4 comment sweep, correctly absent. Things task disposition,
Task 8 Step 4. Two items the spec did not anticipate and this plan adds: the API route
renames (Task 6) and the environment variable (Task 5).

**Placeholder scan.** No TBDs. Every code step carries the actual content. The one thing an
executor must derive rather than copy is the exact fetch-URL line numbers in Task 6 Step 4,
which shift after Tasks 3 to 5; the surrounding text identifies them unambiguously.

**Type consistency.** The Task 3 Interfaces block is the single source for every renamed
symbol, and Tasks 4 to 7 use only names from it. `CategorizeReport` in Task 6 Step 3 matches
`CategoriseReport`→`CategorizeReport` in Task 3. `AuthorizedFigures` in Task 4 matches Task
3. Route paths in Task 6 match the directories moved in Task 6 Step 1.

**One risk worth naming.** Task 3 Step 2 is a large mechanical replace. Its safety rests on
every listed name being impossible as ordinary English, which is why the six that are not
were split into Task 4. If an executor adds a name to the Task 3 list, they must check that
it cannot appear in British prose first.
