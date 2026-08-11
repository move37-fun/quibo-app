# CLAUDE.md context diet — routing traps to path-scoped rules

**Date:** 2026-08-11
**Status:** Design approved, ready for implementation
**Scope:** `quibo-app` only. Global `~/.claude` files are deliberately excluded (see
[Out of scope](#out-of-scope)).

## Problem

Every session in this repo starts with roughly 81,000 tokens of context before a single
word of work. `CLAUDE.md` is **14,866 tokens** of that, loaded in full on every session
regardless of what the session is about.

Measured breakdown of the baseline:

| Contributor | Tokens | Reducible |
| --- | ---: | --- |
| `quibo-app/CLAUDE.md` | 14,866 | yes |
| claude.ai connectors (~400 tool names + instruction blocks) | ~6,500–7,500 | partly |
| Global `~/.claude` (CLAUDE.md, RTK.md, MCP.md, 6 rules, MEMORY.md) | ~7,400 | separate spec |
| `.claude/rules/git-workflow.md` (no frontmatter, always loads) | 886 | maybe |
| Harness baseline (system prompt, built-in tool schemas) | ~12,000–15,000 | **no** |
| The other 9 `.claude/rules/*.md` | 0 when idle | already correct |

Inside `CLAUDE.md`, one section dominates:

| Section | Tokens | Share |
| --- | ---: | ---: |
| **Corrections & gotchas** | **6,527** | **44%** |
| Document Intake | 1,296 | 9% |
| Essential Commands | 794 | 5% |
| Project Overview | 713 | 5% |
| everything else (18 sections) | 5,536 | 37% |

## The key insight

**The mechanism to fix this already exists in this repo and is proven.** Nine of the ten
files in `.claude/rules/` carry `paths:` frontmatter and load only when the session touches
a matching file. Those nine hold about **24,900 tokens that correctly stay dormant**.

`git-workflow.md` is the only rule without frontmatter, which is why it — and only it —
appears in every session alongside `CLAUDE.md`.

So this is not a writing exercise or a deletion exercise. It is a **routing** exercise:
move each trap to the rule whose paths already cover the code the trap is about.

## Goals

1. Cut always-loaded context materially, with no information destroyed.
2. Keep every trap firing at the moment it can bite.
3. Use the repo's existing mechanism rather than inventing one.
4. Base any removal on evidence, never on judgment about what "looks stale".

## Decisions

| Decision | Choice | Rationale |
| --- | --- | --- |
| Mechanism | Extend the existing `paths:`-scoped rules | Already proven across 9 rules and ~24,900 deferred tokens |
| Command-and-meta traps | **Stay inline in CLAUDE.md** | They fire while running a command, when no triggering file is open |
| Pruning | Evidence-based only | A stale trap usually means the doc is wrong, not the trap worthless |
| Test-enforced traps | Prose shrinks to *why* + pointer | The test is the real guardrail; the prose is explanation |
| Connectors | Prune only never-used ones, at claude.ai | Blanket-disabling would cost 6 connectors that are actually used |
| Global `~/.claude` files | Separate spec and PR | Different repo; same split as the mcp-lens work |

### Rejected alternatives

- **One `.claude/rules/gotchas.md` with broad paths.** Smallest diff, but it loads all
  6,527 tokens the moment any matching path is touched, and its paths would have to be
  broad enough to cover everything — barely better than always-on, and it loses the
  "this trap fires with this code" precision.
- **`disableClaudeAiConnectors: true` in this repo.** Would save ~6,300 tokens, but of the
  ten authenticated connectors, **eight are in use** (Gmail, Notion, n8n, Calendar,
  Supabase, Twilio, Cloudflare, Drive). Destroying eight useful integrations to remove two
  unused ones is the wrong trade.
- **Converting all 23 traps into tests.** The strongest form — a test cannot rot — and the
  repo already does it five times. But it is a large engineering programme, not a doc
  restructure. Adopted opportunistically instead (see below), not wholesale.

## Evidence sweep — what is actually stale

Every trap's concrete claim was checked against the tree before any content moved.

**Result: all 23 traps in Corrections & gotchas verify as currently accurate.** There is
nothing to prune there. Three apparent anomalies were false alarms caused by wrongly scoped
searches, and are recorded here so the next audit does not re-raise them:

| Apparent anomaly | Reality |
| --- | --- |
| `SA_PDF_TEMPLATE_VERSION` not found | It lives in `app/api/prepared-return/route.ts`; the search was scoped to `lib/` |
| `PDF.create` present in `lib/filing/` | The hit is a comment at `lib/filing/sa103s-pdf.ts:329` stating the cover page is drawn onto an inserted page *rather than* a standalone `PDF.create()` — the code obeys the trap |
| `clampStep` not in `resume.ts` | It is defined there; the search matched call sites in `use-step-url.ts` |

All eight flag states claimed by CLAUDE.md also verify: `BILLING_ENABLED = false`,
`BANK_FEED_ENABLED = false`, `RATES_SIGNED_OFF = true`,
`EXPENSE_TAXONOMY_SIGNED_OFF = true`, and `AI_PARSE_ENABLED`,
`ADMIN_DASHBOARD_ENABLED`, `CUSTOMER_DASHBOARD_ENABLED`, `PAPER_POST_FLOW_ENABLED`
env-gated exactly as described.

**One genuine drift found.** The Document Intake section states the categorise library is
unwired and that "**nothing imports the library**". That sentence is falsified by a grep:
`components/dashboard/GroupLines.tsx` imports `MerchantGroup` from
`lib/expense-categorise/types`. The import is **type-only**, so it is erased at compile time
and the library is still functionally unwired — the substance of the claim holds. But the
wording is exactly the kind that trap #1 ("Believing a 'built but not mounted' line without
grepping for the import") exists to prevent, and it will mislead the next reader who greps.

**Fix:** restate as "no runtime importer — `components/dashboard/GroupLines.tsx` imports
types only, which are erased at build time". Corrected, not deleted.

## Routing map

Seventeen traps route out; six stay.

### Seven new rule files

| New rule | `paths:` | Traps | ~Tokens |
| --- | --- | --- | ---: |
| `filing.md` | `lib/filing/**`, `app/api/prepared-return/**`, `public/hmrc/**` | wrong tax year; `PDF.create` determinism; HMRC comb `£` cell; box 28/31; 5Q/6Q; SA100 AcroForm | ~1,200 |
| `migrations.md` | `supabase/migrations/**`, `test/migrations.test.ts` | duplicate version prefix; SECURITY DEFINER grants | ~790 |
| `calculator.md` | `components/Calculator.tsx`, `lib/calculator/**`, `components/file-help/**` | `?step=prepare_return` declaration bypass | ~354 |
| `privacy.md` | `app/privacy/**`, `config/subprocessors.ts`, `test/subprocessors-gate.test.ts` | dark-vendor naming; Anthropic DPA | ~439 |
| `deployment.md` | `middleware.ts`, `wrangler.jsonc`, `open-next.config.ts`, `next.config.ts` | Next 16 `proxy.ts` | ~139 |
| `rates.md` | `config/tax-rates.ts`, `config/trade-rates.ts`, `lib/engine/**` | sign-off scope | ~313 |
| `routing.md` | `app/[slug]/**`, `lib/content/**` | ISR-not-static | ~89 |

### Three existing rules absorb the rest

| Rule | Trap | Note |
| --- | --- | --- |
| `consent.md` | consent cookie `Path=/` (2,391 chars — largest single entry) | paths already match |
| `document-intake.md` | `parsed_statements.outcome`; statement-parse reconciliation leak | **`lib/statement-parse/**` must be ADDED to its paths** — it is absent today, a latent gap |
| `lead-capture.md` | `leads.source` vs `campaign` | paths already match |

### Six stay inline (~1,212 tokens)

`next lint`; `wrangler secret put` with no TTY; Worker status propagation after a secret
put; the Vitest/worktree `useContext` collision; the "built but not mounted" doc-hygiene
trap; and the sign-off-scope reminder's cross-cutting half.

The rule: **a trap that fires while running a command, not while editing a file, must stay
inline.** Path-scoping `next lint` to `package.json` would hide it from every session that
runs the command without opening that file — which is all of them. This is the one way
this restructure could do real harm, and it is why the section keeps a residue rather than
emptying.

### Test-enforced traps shrink

Five routed traps already have mechanical enforcement: `test/migrations.test.ts` (duplicate
versions, SECURITY DEFINER grants), `RECONCILIATION_LEAK_MARKERS` in
`lib/statement-parse/protocol.ts`, `test/subprocessors-gate.test.ts`, and
`lib/filing/sa103s-pdf.test.ts` (the `£`-cell derivation). In those rules the prose keeps
the *why* and points at the test rather than restating the mechanism, since the test is
what actually holds the line.

## Connectors

Ten claude.ai connectors are authenticated. Eight are in use and stay untouched: Gmail,
Notion, n8n, Google Calendar, Supabase, Twilio, Cloudflare, Google Drive.

Two are never used — **beehiiv (~175 tools, ~2,285 tokens) and SlidesGPT** — along with
14 unauthenticated stubs (Figma, Xero, Canva, Brevo, Coupler, Docusign, Local Falcon,
Lusha, Make, Polar, Supermetrics, Windsor, meta_ads, tldv) costing ~400 tokens between them.

These are removed in **claude.ai's connector settings**, not in this repo — Claude Code's
`disableClaudeAiConnectors` is all-or-nothing and would take the eight useful ones with it.
beehiiv and SlidesGPT were removed by Gabriel on 2026-08-11; **this is not verifiable from
inside a running session**, because the tool list is fixed at session start. Confirm in a
new session with `/context`, or by checking whether `mcp__claude_ai_beehiiv__*` still
appears.

Note also that claude.ai Supabase duplicates the project's own `supabase` and
`supabase-live` servers, so this repo carries three copies of the same Supabase instruction
block. Kept anyway, at Gabriel's request, because the connector is used elsewhere.

## Verification

The risk in a docs move is silent loss. Three checks:

1. **No trap lost.** For each of the 23 entries, a distinctive verbatim phrase must appear
   **exactly once** across `CLAUDE.md` plus `.claude/rules/`. Zero occurrences means content
   was dropped; two means it was duplicated.
2. **Every new rule parses as a scoped rule** — YAML frontmatter with a non-empty `paths:`
   list, matching the shape of the nine existing rules.
3. **Every `paths:` entry matches something real.** A typo'd glob produces a rule that never
   loads — a silent failure indistinguishable from deletion.

Plus the repo's standard gate: `npm test`, `npm run typecheck`, `npm run lint`. No `next build`
is required — this change touches only Markdown, and a worktree without `npm ci` cannot build
anyway.

## Expected result

| | Before | After |
| --- | ---: | ---: |
| `CLAUDE.md` | 14,866 | ~5,000 |
| Connectors | ~7,000 | ~4,300 |
| **Session baseline** | **~81,000** | **~68,000** |

About a 16% cut. Deliberately not overstated: most of the remainder is harness baseline
(~12,000–15,000 of system prompt and built-in tool schemas) that neither this repo nor its
config controls.

## Out of scope

- **Global `~/.claude` files** (~7,400 tokens: global CLAUDE.md, RTK.md, MCP.md, six
  behavioural rules, MEMORY.md). Another repo, another PR. Note MCP.md grew by ~600 tokens
  when mcp-lens was documented, so it is now the largest of them.
- **Adding frontmatter to `git-workflow.md`.** It is 886 tokens and genuinely
  cross-cutting; there is no honest `paths:` list for "how we use git".
- **Converting traps to tests.** Valuable, but a separate engineering effort.
- **Reducing the harness baseline.** Not controllable from here.

## Definition of done

1. Seven new rule files created, each with valid `paths:` frontmatter.
2. `document-intake.md` paths extended with `lib/statement-parse/**`.
3. Three existing rules absorb their traps.
4. `CLAUDE.md` Corrections section reduced to the command-and-meta traps plus a pointer.
5. The categorise "nothing imports the library" sentence corrected.
6. All three verification checks pass; `npm test`, `typecheck` and `lint` green.
7. Shipped as a branch → PR into `develop`, squash-merged, per the repo's git rule.
