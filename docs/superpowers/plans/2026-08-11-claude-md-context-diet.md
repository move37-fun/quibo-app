# CLAUDE.md Context Diet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut `CLAUDE.md` from 14,866 to ~5,000 always-loaded tokens by routing 17 file-specific traps into path-scoped `.claude/rules/` files, losing no information.

**Architecture:** Extend the repo's existing rule mechanism. Nine `.claude/rules/*.md` already carry `paths:` frontmatter and load only when a matching file is touched. Seven new rules are added and three existing ones extended; the six command-and-meta traps stay inline because they fire when no triggering file is open.

**Tech Stack:** Markdown and YAML frontmatter only. Verification in Python 3 (stdlib) and the repo's existing `npm test` / `typecheck` / `lint`.

**Spec:** `docs/superpowers/specs/2026-08-11-claude-md-context-diet-design.md`

## Global Constraints

- **British English** throughout — this repo overrides the American-English global default (`organise`, `categorise`, `behaviour`, `licence` as noun). Never respell an external identifier.
- **Content moves verbatim.** Trap text is cut and pasted, never retyped or paraphrased — retyping is how information is silently lost.
- **Every new rule needs valid `paths:` frontmatter.** A rule without it loads always (that is why `git-workflow.md` does); a rule with a typo'd glob loads never.
- **Six traps stay inline:** `next lint`; `wrangler secret put` with no TTY; Worker status propagation; the Vitest/worktree `useContext` collision; the "built but not mounted" doc trap.
- **No `next build`.** Markdown-only change, and a worktree without `npm ci` cannot build.
- **Never commit to `develop`/`main`.** Work is on `docs/claude-md-context-diet`; PR into `develop`.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before committing.

## Verified Facts

Measured 2026-08-11. Do not re-derive.

- `CLAUDE.md` is 53,516 chars / 14,866 tokens. "Corrections & gotchas" is 23,520 chars / 6,527 tokens across **23** entries.
- Entry indices (0-based, as extracted) and destinations are in the routing table below.
- The extracted entries are cached at `~/.claude/jobs/df21b623/tmp/gotchas.json` as a JSON array of 23 verbatim strings.
- All 23 traps verify as accurate. Nothing in Corrections is stale.
- One drift: Document Intake says the categorise library has "nothing imports the library"; `components/dashboard/GroupLines.tsx` imports `MerchantGroup` from it (type-only).
- `document-intake.md` paths do **not** include `lib/statement-parse/**`.

## Routing table

| # | Trap (first words) | Destination |
| ---: | --- | --- |
| 0 | Trusting a blanket sign-off claim | `rates.md` |
| 1 | Believing a "built but not mounted" line | **inline** |
| 2 | Running `next lint` | **inline** |
| 3 | Assuming `[slug]` / `[town]` pages are statically prerendered | `routing.md` |
| 4 | Using Next 16's `proxy.ts` | `deployment.md` |
| 5 | Running `wrangler secret put` without a TTY | **inline** |
| 6 | Reading `leads.source` as the campaign | `lead-capture.md` |
| 7 | Giving two migrations the same version prefix | `migrations.md` |
| 8 | Reading a Worker's HTTP status seconds after | **inline** |
| 9 | Debugging a `useContext` null | **inline** |
| 10 | Locking a `SECURITY DEFINER` function down | `migrations.md` |
| 11 | "Helpfully" telling the statement-parse model | `document-intake.md` |
| 12 | Letting the paper-post flow generate a return | `filing.md` |
| 13 | Building any part of the generated PDF | `filing.md` |
| 14 | Counting the leftmost cell of an HMRC money comb | `filing.md` |
| 15 | Deriving SA103S box 28/31 | `filing.md` |
| 16 | Answering SA103S 5Q/6Q with a default | `filing.md` |
| 17 | Asserting a filled SA100 AcroForm value | `filing.md` |
| 18 | Naming a built-but-dark vendor | `privacy.md` |
| 19 | Hunting for a signed Anthropic DPA | `privacy.md` |
| 20 | Making the calculator's step restorable | `calculator.md` |
| 21 | Trusting the consent cookie's `Path=/` | `consent.md` |
| 22 | Trusting `parsed_statements.outcome` | `document-intake.md` |

---

### Task 1: Generate the seven new rule files

**Files:**
- Create: `.claude/rules/{filing,migrations,calculator,privacy,deployment,rates,routing}.md`
- Read: `~/.claude/jobs/df21b623/tmp/gotchas.json`

**Interfaces:**
- Consumes: the cached verbatim entries.
- Produces: seven rules, each with `paths:` frontmatter, a one-paragraph intro, and its traps under a `## Traps` heading.

- [ ] **Step 1: Write a generator that assembles files from the cached entries**

Assembling mechanically guarantees the text is byte-identical to what was removed. Write `scripts/tmp-route-gotchas.py` (deleted in Task 5, never committed):

```python
import json, pathlib
E = json.load(open("/Users/gabriel.guerin/.claude/jobs/df21b623/tmp/gotchas.json"))
RULES = {
 "filing": (["lib/filing/**","app/api/prepared-return/**","public/hmrc/**",
             "components/file-help/**"], [12,13,14,15,16,17],
   "HMRC paper-post return generation..."),
 # ... one entry per rule
}
for name,(paths,idxs,intro) in RULES.items():
    fm = "---\npaths:\n" + "".join(f'  - "{p}"\n' for p in paths) + "---\n\n"
    body = f"# {name}\n\n{intro}\n\n## Traps\n\n" + "\n\n".join(E[i] for i in idxs) + "\n"
    pathlib.Path(f".claude/rules/{name}.md").write_text(fm+body, encoding="utf-8")
```

- [ ] **Step 2: Run it and confirm seven files exist with frontmatter**

Run: `python3 scripts/tmp-route-gotchas.py && head -4 .claude/rules/filing.md`
Expected: `---`, `paths:`, a quoted glob.

- [ ] **Step 3: Hand-write each rule's intro paragraph**

The generator emits a placeholder intro. Replace each with real prose explaining what the area is and why the traps below exist, in the voice of the existing rules. Where a trap is test-enforced, add the pointer (e.g. "`test/migrations.test.ts` fails a duplicate at CI time").

- [ ] **Step 4: Commit**

```bash
git add .claude/rules/
git commit -m "docs(rules): add seven path-scoped rules for the file-specific traps"
```

---

### Task 2: Extend the three existing rules

**Files:**
- Modify: `.claude/rules/consent.md` (append entry 21)
- Modify: `.claude/rules/document-intake.md` (append entries 11, 22; **add `lib/statement-parse/**` to `paths:`**)
- Modify: `.claude/rules/lead-capture.md` (append entry 6)

- [ ] **Step 1: Add the missing path to `document-intake.md`**

Its `paths:` list has no `lib/statement-parse/**`, so the reconciliation-leak trap would land in a rule that never loads when that code is edited. Add it alongside `lib/bank-statements/**`.

- [ ] **Step 2: Append each trap under a `## Traps` heading**

Create the heading if absent; paste the entry verbatim.

- [ ] **Step 3: Commit**

```bash
git add .claude/rules/
git commit -m "docs(rules): route three traps into the existing scoped rules"
```

---

### Task 3: Rewrite the CLAUDE.md Corrections section

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Replace the section body with the six inline traps plus a pointer**

Keep entries 1, 2, 5, 8, 9 verbatim. Add a lead paragraph explaining the split — that file-specific traps now live in `.claude/rules/` and load with the code they concern, and that **a new trap goes to the rule matching its paths, or here if it fires on a command**. Without that instruction the section refills over time and the saving evaporates.

- [ ] **Step 2: Fix the categorise drift**

In Document Intake, replace "nothing imports the library" with "no runtime importer — `components/dashboard/GroupLines.tsx` imports types only, which are erased at build time".

- [ ] **Step 3: Measure**

Run: `python3 -c "print(len(open('CLAUDE.md').read())//36*10)"` — expect roughly 5,000 tokens.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: route file-specific traps out of CLAUDE.md into scoped rules"
```

---

### Task 4: Verification

**Files:**
- Create (temporary): `scripts/tmp-verify-routing.py`

- [ ] **Step 1: Assert no trap was lost or duplicated**

For each of the 23 entries take a distinctive ~60-char slice and count occurrences across `CLAUDE.md` + `.claude/rules/*.md`. Every count must be exactly 1.

```python
import json, pathlib, sys
E = json.load(open("/Users/gabriel.guerin/.claude/jobs/df21b623/tmp/gotchas.json"))
corpus = {p: p.read_text(encoding="utf-8")
          for p in [pathlib.Path("CLAUDE.md"), *pathlib.Path(".claude/rules").glob("*.md")]}
bad = 0
for i, e in enumerate(E):
    probe = " ".join(e.split())[20:90]
    hits = [p.name for p, t in corpus.items() if probe in " ".join(t.split())]
    if len(hits) != 1:
        print(f"FAIL entry {i}: {len(hits)} occurrence(s) {hits}"); bad += 1
print("no-trap-lost:", "FAIL" if bad else "PASS")
sys.exit(1 if bad else 0)
```

- [ ] **Step 2: Assert every rule has valid frontmatter and real globs**

Each `.claude/rules/*.md` except `git-workflow.md` must open with `---`, contain a non-empty `paths:` list, and every glob must match at least one existing path (`pathlib.Path().glob`). A glob matching nothing is a rule that never loads.

- [ ] **Step 3: Run the repo gate**

Run: `npm test`, `npm run typecheck`, `npm run lint`
Expected: all green. (Markdown-only change; no `next build`.)

---

### Task 5: Ship

- [ ] **Step 1: Delete the temporary scripts**

```bash
rm -f scripts/tmp-route-gotchas.py scripts/tmp-verify-routing.py
git status --porcelain
```

- [ ] **Step 2: Commit the spec and plan**

```bash
git add docs/superpowers/
git commit -m "docs: add the context-diet spec and implementation plan"
```

- [ ] **Step 3: Push and open the PR into develop**

```bash
git push -u origin docs/claude-md-context-diet
gh pr create --base develop --title "docs: route CLAUDE.md traps into path-scoped rules"
```

---

## Self-Review

**Spec coverage:** seven new rules (T1); `document-intake.md` path gap and the three existing rules (T2); CLAUDE.md rewrite, the inline residue, the refill instruction, and the categorise drift fix (T3); all three verification checks plus the repo gate (T4); temp-script cleanup and PR (T5). Connector pruning is a claude.ai action already taken by Gabriel and is not implementable here — the spec records how to confirm it.

**Placeholders:** the generator's `RULES` dict is abbreviated with `# ... one entry per rule`; the routing table above supplies every index, and Task 1 Step 3 covers the intros. No other step defers content.

**Type consistency:** entry indices are 0-based everywhere and match the extraction order in `gotchas.json`; the routing table, the generator, and the verifier all key off the same indices.
