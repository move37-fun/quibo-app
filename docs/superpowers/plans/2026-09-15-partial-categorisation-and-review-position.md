# Partial Categorisation and Review Position Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A batch whose credit card statements fail still categorises its bank statements, the customer is told which documents could not be used and why, and the journey rail stops reporting a failed parse as progress.

**Architecture:** The two document families already have their own gates and their own chains. What is missing is that the batch verdict collapses them into one answer, so any single failure discards a family that was perfectly good. This plan gives a failed file its family, makes the verdict per family, and lets categorisation run over whichever chains actually reconciled. Separately, the `ai_review` station currently keys on "any `parsed_statements` row exists", which a failed parse satisfies, so it repoints at "categorisation produced something".

**Tech Stack:** TypeScript strict, Vitest, Biome, Supabase, Next.js 16 App Router, Cloudflare Workers via OpenNext.

**Spec:** No design doc. This is defect work arising from Gabriel's staging test of 2026-09-15, diagnosed in this session. The three root causes and their evidence are recorded under "Why this exists" below.

## Global Constraints

- **British English** in prose, comments, commit messages and our own identifiers. Never respell an external name. ⚠️ `categorize_proposals`, `sourceType`, `reconcileCardStatement` and the rest of the existing American spellings in this area are the established code convention and stay exactly as they are.
- **No em dashes in user-facing copy.** `npm run check:no-em-dash` fails the build.
- **Never commit to `develop` or `main`.** Branch, PR, squash-merge; the PR title is the Conventional Commit.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint`. Judge the run by `numFailedTestSuites` as well as failed tests.
- **Use the LOCAL biome binary** (`./node_modules/.bin/biome`).
- **In a worktree, git needs an absolute binary path** (`/usr/bin/git`).
- ⛔ **The reconciliation gates themselves do not move.** No tolerance is introduced, no figure is derived, and no unreconciled statement reaches a return. This plan changes only which files a failure is allowed to take down with it.

---

## Why this exists

Gabriel uploaded six bank statements and twelve credit card statements on staging and reached the Questions step with nothing categorised. Three independent causes, each verified in the code:

1. **The fixtures cannot reconcile, and the parser is right.** Every card statement prints "New Balance" and no previous balance, substituting Credit Limit and Available Credit for the usual summary block, so `missing_balances` is correct. Deriving the missing figure would be tautological: on `cc_statement_01` purchases total £1,540.70 and payments £970.00 against a new balance of £1,540.70, so a derived previous balance closes the identity by construction. The bank fixtures do not chain either (01 closes at £9,575.90, 02 opens at £4,754.00). **Nothing in this plan fixes the fixtures, and this plan alone will not make that data categorise.**
2. **One failed file blocks both families.** `assessBatchForGrouping` returns `incomplete` unless every file in the batch reconciled, before any per-family logic runs. Even past that, a failure in either chain returns one `unchained` verdict and discards the good chain. `nextStep` separately stops the whole run on any `failed` status. **This is what Tasks 1 to 3 fix.**
3. **A failed parse counts as journey progress.** `loadCaseArtefacts` counts `parsed_statements` with no filter on outcome, and a failed parse writes a row, so `hasArtifact("ai_review")` goes true on the first failure and the position jumps to `questions` with nothing to ask. **This is what Task 4 fixes.**

---

## The four traps this work can produce

1. **Deriving a missing balance, or telling the model the reconciliation identity.** A model that knows `previous + purchases − payments = new` will satisfy it by inventing the line that closes the gap, and the result arrives looking like success. `RECONCILIATION_LEAK_MARKERS` plus a per-family test enforce this. Nothing here goes near a prompt.
2. **Introducing a tolerance.** Aaron set the materials shortfall at `1.0` and was given the alarm-fatigue counter-argument verbatim and overruled it. "Be more forgiving about missing information" is not this plan's job: an unreconciled statement still reaches nothing.
3. **Attributing an `unparsed` file to a family.** A `failed` status has a persisted `parsed_statements` row carrying `sourceType`, so its family is known. An `unparsed` or `no_file` status has no row, so it has no family here, and guessing one would silently let a batch categorise while a file was still in flight. Those two keep blocking batch-wide.
4. **Letting a partial run look like a clean one to ops.** A batch that categorises three of four families is still a batch a human should look at. The stall alert must still fire, even though the run now continues.

---

## File Structure

**Modified**
- `lib/bank-statements/parsed-status.ts`: `FileParseStatus["failed"]` gains `source`; `assessBatchForGrouping` becomes per family
- `lib/bank-statements/pipeline.ts`: `runCategorize`'s guard accepts a partial verdict
- `lib/bank-statements/pipeline-steps.ts`: `nextStep` stops per family, not per batch
- `lib/bank-statements/pipeline-runner.ts`: a partial run still alerts ops
- `lib/journey/stations.ts`: `ai_review` keys on proposals
- `lib/case-status/store.ts`: count `categorize_proposals`
- `lib/upload/parse-progress.ts`: carry a customer-safe reason, and separate "cannot check" from "could not read"
- `components/upload/ParseProgressList.tsx`: render the reason
- `CLAUDE.md`, `.claude/rules/document-intake.md`

**Created**
- `lib/upload/parse-failure-reason.ts` + test

---

### Task 1: A failed file knows which family it belonged to

**Files:**
- Modify: `lib/bank-statements/parsed-status.ts` (`FileParseStatus`, `summarizeParsedFiles`)
- Test: `lib/bank-statements/parsed-status.test.ts`

**Interfaces:**
- Produces: `FileParseStatus` failed variant becomes `{ kind: "failed"; source: StatementSourceType; reconCode: string | null; detail: string | null }`.

**Why this is the first task.** Per-family gating is impossible without it. `summarizeParsedFiles` already routes every row to its family's pass by the row's persisted `sourceType`, and then throws that away on the failure path: `if (bank.kind === "failed") return bank;`. The information is in hand and simply not carried.

- [ ] **Step 1: Write the failing test**

```ts
it("stamps a failed bank row with its family", () => {
  const statuses = summarizeParsedFiles(
    ["a.pdf"],
    [failedRow({ filePath: "a.pdf", sourceType: "bank", reconCode: "balance_mismatch" })],
  );
  expect(statuses[0]).toMatchObject({ kind: "failed", source: "bank" });
});

it("stamps a failed credit card row with its family", () => {
  const statuses = summarizeParsedFiles(
    ["a.pdf"],
    [failedRow({ filePath: "a.pdf", sourceType: "credit_card", reconCode: "missing_balances" })],
  );
  expect(statuses[0]).toMatchObject({ kind: "failed", source: "credit_card" });
});

it("leaves unparsed and no_file without a family, because no row exists to name one", () => {
  const statuses = summarizeParsedFiles(["a.pdf", "b.pdf"], []);
  expect(statuses[0]).not.toHaveProperty("source");
});
```

Read the existing suite first for its row-building helper; do not assume `failedRow` exists under that name.

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/bank-statements/parsed-status.test.ts -t family`
Expected: FAIL, `source` is undefined on the failed status.

- [ ] **Step 3: Carry the family through**

Widen the union:

```ts
  | {
      kind: "failed";
      /**
       * Which family this file was parsed as, from the row's PERSISTED
       * `sourceType`, never sniffed.
       *
       * ⛔ PRESENT ON `failed` AND DELIBERATELY ABSENT ON `unparsed`/`no_file`.
       * A failed file has a `parsed_statements` row, so its family is a fact. An
       * unparsed one has no row at all, and inventing a family for it would let a
       * batch categorise while one of its files was still in flight.
       */
      source: StatementSourceType;
      reconCode: string | null;
      detail: string | null;
    };
```

In `summarizeParsedFiles`, stamp it at the two return points:

```ts
    if (bank.kind === "failed") return { ...bank, source: "bank" };
    if (card.kind === "failed") return { ...card, source: "credit_card" };
```

The generic `summarizeFiles` engine stays family-blind; the stamping happens where the family is already known, which is the same place the `reconciled` variants are stamped today.

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run lib/bank-statements/parsed-status.test.ts`
Expected: PASS. Fix any consumer that constructs a `failed` status literal, including test fixtures, by adding `source`.

- [ ] **Step 5: Typecheck, lint, commit**

```bash
npm run typecheck && ./node_modules/.bin/biome check .
/usr/bin/git -C "$PWD" add lib/bank-statements/parsed-status.ts lib/bank-statements/parsed-status.test.ts
/usr/bin/git -C "$PWD" commit -m "refactor(parse): carry a failed file's document family on its status"
```

---

### Task 2: The batch verdict becomes per family

**Files:**
- Modify: `lib/bank-statements/parsed-status.ts` (`BatchGroupingVerdict`, `assessBatchForGrouping`)
- Test: `lib/bank-statements/parsed-status.test.ts`

**Interfaces:**
- Consumes: `FileParseStatus["failed"].source` (Task 1).
- Produces:
  ```ts
  export interface BlockedFamily {
    source: StatementSourceType;
    reason: "unreadable" | "broken" | "period_unreadable";
  }
  export type BatchGroupingVerdict =
    | { kind: "ready"; chains: ReconciledChain[]; blocked: readonly BlockedFamily[] }
    | { kind: "incomplete"; reconciled: number; files: number }
    | { kind: "unchained"; reason: BatchUnchainedReason };
  ```

**The rule, precisely.**

1. Any `unparsed` or `no_file` status anywhere, or an empty batch, still returns `incomplete`. Parsing is not finished, or a file is unusable, and neither is a per-family question.
2. Otherwise every status is `reconciled` or `failed`, and each carries a `source`. Partition by it.
3. A family is **usable** when it has at least one reconciled statement, no failed statement, and its own chain reconciles. Otherwise it is **blocked**, with `unreadable` when it holds a failure and the chain's own reason when it does not.
4. At least one usable chain gives `ready`, carrying the usable chains and the blocked families.
5. No usable chain gives `incomplete` when any status is `failed`, and `unchained` otherwise, with `broken` winning over `period_unreadable` exactly as today.

⚠️ **Rule 5's two branches are not interchangeable, and collapsing them changes an operator-facing code.** `incomplete` means we could not read everything; `unchained` means we read it all and it does not join. `runCategorize` renders them as `batch_incomplete` and `batch_unchained`, so a batch holding a failed file must keep reporting `incomplete` even though the reason it has no usable chain is now computed per family.

⚠️ **Rule 5 preserves today's behaviour for the case Gabriel actually hit.** His bank chain is broken too, so his batch still produces nothing. That is correct: this plan does not invent a chain that does not join.

- [ ] **Step 1: Write the failing tests**

```ts
describe("a batch with one good family and one bad", () => {
  it("is ready on the bank chain when every card file failed", () => {
    const verdict = assessBatchForGrouping([
      reconciledBank(jan), reconciledBank(feb),
      { kind: "failed", source: "credit_card", reconCode: "missing_balances", detail: null },
    ]);
    expect(verdict.kind).toBe("ready");
    expect(verdict.chains.map((c) => c.source)).toEqual(["bank"]);
    expect(verdict.blocked).toEqual([{ source: "credit_card", reason: "unreadable" }]);
  });

  it("is ready on the card chain when every bank file failed", () => {
    const verdict = assessBatchForGrouping([
      reconciledCard(jan), reconciledCard(feb),
      { kind: "failed", source: "bank", reconCode: "balance_mismatch", detail: null },
    ]);
    expect(verdict.kind).toBe("ready");
    expect(verdict.chains.map((c) => c.source)).toEqual(["credit_card"]);
  });

  it("blocks a family whose files all reconciled but whose chain does not join", () => {
    const verdict = assessBatchForGrouping([
      reconciledBank(jan), reconciledBank(marchWithAGap),
      reconciledCard(cardJan), reconciledCard(cardFeb),
    ]);
    expect(verdict.kind).toBe("ready");
    expect(verdict.chains.map((c) => c.source)).toEqual(["credit_card"]);
    expect(verdict.blocked).toEqual([{ source: "bank", reason: "broken" }]);
  });

  it("is INCOMPLETE when no family is usable and something failed to parse", () => {
    // Not `unchained`: a failure means we could not read everything, which is a
    // different operator-facing code from "we read it all and it does not join".
    const verdict = assessBatchForGrouping([
      reconciledBank(jan), reconciledBank(marchWithAGap),
      { kind: "failed", source: "credit_card", reconCode: "missing_balances", detail: null },
    ]);
    expect(verdict.kind).toBe("incomplete");
  });

  it("is unchained when no family is usable and every file DID parse", () => {
    const verdict = assessBatchForGrouping([
      reconciledBank(jan), reconciledBank(marchWithAGap),
      reconciledCard(cardJan), reconciledCard(cardMarchWithAGap),
    ]);
    expect(verdict.kind).toBe("unchained");
  });

  it("is still incomplete while any file is unparsed, whatever the families say", () => {
    const verdict = assessBatchForGrouping([
      reconciledBank(jan), reconciledBank(feb), { kind: "unparsed" },
    ]);
    expect(verdict.kind).toBe("incomplete");
  });

  it("is still incomplete on an unusable file", () => {
    const verdict = assessBatchForGrouping([reconciledBank(jan), { kind: "no_file" }]);
    expect(verdict.kind).toBe("incomplete");
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run lib/bank-statements/parsed-status.test.ts -t "one good family"`
Expected: FAIL. The first case returns `incomplete` today, which is the bug.

- [ ] **Step 3: Rewrite `assessBatchForGrouping`**

Replace the early `reconciled.length !== statuses.length` gate with the rule above. Keep `chainFailureReason` and the `broken` precedence untouched. Carry this comment on the function, replacing the "whatever family it belonged to" line, which this task deliberately reverses:

```ts
/**
 * ⚠️ THIS USED TO FAIL THE WHOLE BATCH FOR ONE BAD FILE, AND THAT WAS THE BUG.
 * A subbie who sent good bank statements and unreadable card statements got
 * nothing categorised at all, because the verdict was computed over the batch
 * rather than over each family's own chain. The gates have not moved: a family is
 * usable only when every one of ITS files reconciled and ITS chain joins. What
 * changed is that one family's failure no longer discards another family's
 * perfectly good run.
 *
 * ⛔ `unparsed` AND `no_file` STILL BLOCK THE WHOLE BATCH. They carry no
 * `source`, because neither has a `parsed_statements` row to name one, and
 * guessing a family for a file still in flight would let a batch categorise
 * before it was finished.
 */
```

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run lib/bank-statements/parsed-status.test.ts`
Expected: PASS.

- [ ] **Step 5: Check every consumer of the ready variant**

Grep for `kind === "ready"` and for `candidateLinesForVerdict`. Confirm that `candidateLinesForVerdict` walks `verdict.chains` and therefore already produces lines only for usable families, and that its `resolveSourceIndex` mapping still lines up when a family is absent from `chains`. Add a test asserting that candidate lines from a partial verdict contain no transaction from the blocked family.

- [ ] **Step 6: Typecheck, lint, commit**

```bash
npm test -- lib/bank-statements lib/expense-categorize && npm run typecheck && ./node_modules/.bin/biome check .
/usr/bin/git -C "$PWD" add lib/bank-statements lib/expense-categorize
/usr/bin/git -C "$PWD" commit -m "fix(parse): let one family's failure stop blocking another family's chain"
```

---

### Task 3: The pipeline runs on a partial verdict

**Files:**
- Modify: `lib/bank-statements/pipeline.ts` (`runCategorize`'s guard)
- Modify: `lib/bank-statements/pipeline-steps.ts` (`nextStep`)
- Modify: `lib/bank-statements/pipeline-runner.ts` (the stall alert)
- Test: the colocated suites for each

**Interfaces:**
- Consumes: the verdict from Task 2.

**What changes.** `nextStep` currently stops on `statuses.some(kind === "failed")`, before it ever computes a verdict. That check goes, replaced by the verdict, so a failure that leaves a family usable proceeds to categorise. The `no_file` stop stays where it is.

- [ ] **Step 1: Write the failing test for `nextStep`**

```ts
it("categorises when one family failed but another is usable", () => {
  const decision = nextStep(
    [reconciledBank(jan), reconciledBank(feb), failedCard()],
    { attempted: false },
  );
  expect(decision).toEqual({ kind: "run", step: { kind: "categorise" } });
});

it("still stops when NO family is usable", () => {
  const decision = nextStep([failedCard(), failedBank()], { attempted: false });
  expect(decision.kind).toBe("stop");
});

it("still runs outstanding parses first, even with a failure already recorded", () => {
  const decision = nextStep([failedCard(), { kind: "unparsed" }], { attempted: false });
  expect(decision).toEqual({ kind: "run", step: { kind: "parse", fileIndex: 1 } });
});

it("still stops on an unusable file", () => {
  const decision = nextStep([reconciledBank(jan), { kind: "no_file" }], { attempted: false });
  expect(decision).toEqual({ kind: "stop", reason: "file_unusable" });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/bank-statements/pipeline-steps.test.ts`
Expected: FAIL on the first case, which stops with `parse_failed` today.

- [ ] **Step 3: Replace the batch-wide failure stop with the verdict**

Delete the `statuses.some((status) => status.kind === "failed")` stop. Keep the `no_file` stop above it. Let the existing verdict check decide, and update the comment that currently claims `incomplete` is unreachable there, because it no longer is.

⚠️ Keep the ordering: outstanding parses still come first, in order, so a batch with a failure and an unparsed file still parses the remaining file before any verdict is taken.

- [ ] **Step 4: Relax `runCategorize`'s guard the same way**

`runCategorize` refuses `incomplete` with `batch_incomplete` and `unchained` with `batch_unchained`. Both stay. What changes is only that a `ready` verdict may now carry blocked families, which it passes through to `candidateLinesForVerdict` unchanged. Add a test that it categorises a partial verdict and writes proposals for the usable family only.

- [ ] **Step 5: Keep alerting ops on a partial run**

In `advancePipeline`, a `ready` verdict with a non-empty `blocked` must still reach `notifyOpsPipelineStalled` (or whichever alert names a batch needing a human), while the run continues to categorise. Add a test asserting both happen: the alert fires **and** the decision is `categorise`.

```ts
// A partial run is not a clean run. The subbie gets what we could honestly
// produce, and a human still gets told that some of their documents did not
// make it, because re-uploading is something we may have to ask them to do.
```

- [ ] **Step 6: Run the pipeline suites, typecheck, lint, commit**

```bash
npm test -- lib/bank-statements && npm run typecheck && ./node_modules/.bin/biome check .
/usr/bin/git -C "$PWD" add lib/bank-statements
/usr/bin/git -C "$PWD" commit -m "fix(pipeline): categorise the families that reconciled instead of abandoning the batch"
```

---

### Task 4: AI review means categorisation happened, not that a row exists

**Files:**
- Modify: `lib/journey/stations.ts` (`JourneyArtifacts`, `hasArtifact`)
- Modify: `lib/case-status/store.ts` (`loadCaseArtefacts`)
- Test: `lib/journey/stations.test.ts`, `lib/case-status/store.test.ts`

**Interfaces:**
- Produces: `JourneyArtifacts.proposalCount: number` replaces `parsedStatementCount` as the `ai_review` artefact.

**⚠️ AMENDED AFTER #561 MERGED MID-PLAN (`9ff055f`, 15 Sep 2026).** That PR exported `hasArtifact` and gave it a second consumer, `lib/journey/lead-journey.ts`, which drives the admin Journey card, with a comment saying a second copy of the mapping is how the admin view and the customer rail start disagreeing. `JourneyArtifacts` also gained a third consumer, `lib/admin/lead-detail.ts`. So this task now has a wider blast radius than it was written with:

- **Repointing `ai_review` changes the ADMIN view too, and that is correct.** One definition is the stated design. But read `components/admin/LeadJourneyCard.tsx` before finishing: its copy must still read true when "AI review" means "categorisation produced something" rather than "a row exists". If a label now over- or under-claims, fix the label, not the predicate.
- **`lib/admin/lead-detail.ts` constructs a `JourneyArtifacts`**, so it must supply `proposalCount` too. Find its source for the count rather than defaulting it to 0, which would silently report every lead as stuck before AI review on the admin screen.
- Run `npm test -- lib/admin lib/journey lib/case-status components/admin` rather than just the two suites this task names.

**Also in this task, from the Task 2 review: the admin "held" label.** `lib/admin/lead-detail.ts:194` now reports `chain: "held"` for a batch where one family categorised and another was blocked, where it previously said `broken`. Admin behaviour changed with no admin code change. It is mitigated, because `toBankParseFiles` still lists the failed file per row, but it is inaccurate and this file is already open in this task. Correct it so a partially usable batch is distinguishable from a wholly held one, and add a test that actually exercises a partial verdict: the existing `lead-detail.test.ts` cases **mock `assessBatchForGrouping`**, so they assert nothing about partial verdicts in either direction.

**The defect.** `loadCaseArtefacts` counts `parsed_statements` by lead with no filter on `outcome`, and `recordParsedStatement` writes a row for a failure too. So `hasArtifact("ai_review")` goes true on the first failed parse, `positionFromArtifacts` returns the station after it, and the subbie is reported as being on `questions` while their documents are still being read. That is exactly the rail Gabriel saw on `/upload/<token>/bank`.

**Why proposals and not "reconciled rows".** The station is called AI review and its caption describes work we are doing. It is finished when the reading has produced something to ask about, which is a `categorize_proposals` row. Counting reconciled parses instead would advance the position while categorisation was still running, which is the same bug one step to the right.

- [ ] **Step 1: Write the failing tests**

```ts
it("does not treat a failed parse as AI review progress", () => {
  // Twelve failed card statements wrote twelve parsed_statements rows and
  // produced no proposals. The subbie is still on the review step.
  expect(
    positionFromArtifacts({ ...base, statementBatchCount: 1, proposalCount: 0 }),
  ).toBe("ai_review");
});

it("advances to questions once categorisation has produced something", () => {
  expect(
    positionFromArtifacts({ ...base, statementBatchCount: 1, proposalCount: 9 }),
  ).toBe("questions");
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run lib/journey/stations.test.ts -t "AI review"`
Expected: FAIL, `proposalCount` is not a property of `JourneyArtifacts`.

- [ ] **Step 3: Repoint the artefact**

Replace `parsedStatementCount` with `proposalCount` in `JourneyArtifacts` and in `hasArtifact`'s `ai_review` arm, carrying this comment:

```ts
  /**
   * Proposals categorisation has produced for this lead.
   *
   * ⛔ NOT A COUNT OF PARSED FILES, AND THAT DISTINCTION IS THE WHOLE POINT.
   * `parsed_statements` carries a row for a FAILED parse too, so counting it
   * advanced this station the moment a document could not be read, reporting a
   * subbie as being on the questions step while their statements were still
   * being processed and there was nothing to ask them.
   */
  proposalCount: number;
```

Grep for any other reader of `parsedStatementCount` before deleting it. If none remains, delete it; if one does, leave it and say in its comment what it is and is not for.

- [ ] **Step 4: Count the right table**

In `loadCaseArtefacts`, replace the `parsed_statements` count with `counted("categorize_proposals").eq("lead_id", leadId)`. Confirm that table carries `lead_id`; if it is keyed on batch instead, join through `bank_statement_uploads` and say so in a comment. Add a test that a lead with failed parses and no proposals reports `proposalCount: 0`.

- [ ] **Step 5: Run both suites, typecheck, lint, commit**

```bash
npm test -- lib/journey lib/case-status && npm run typecheck && ./node_modules/.bin/biome check .
/usr/bin/git -C "$PWD" add lib/journey lib/case-status
/usr/bin/git -C "$PWD" commit -m "fix(journey): stop counting a failed parse as AI review progress"
```

---

### Task 5: Tell the subbie which documents could not be used, and why

**Files:**
- Create: `lib/upload/parse-failure-reason.ts`, `lib/upload/parse-failure-reason.test.ts`
- Modify: `lib/upload/parse-progress.ts`, `lib/upload/parse-progress.test.ts`
- Modify: `components/upload/ParseProgressList.tsx`, `components/upload/ParseProgressList.test.tsx`

**Interfaces:**
- Produces:
  - `ParseFailureReason = "unreadable_pages" | "figures_missing" | "does_not_add_up" | "wrong_document" | "generic"`
  - `failureReasonFor(reconCode: string | null): ParseFailureReason`
  - `CustomerFileView` gains `reason: ParseFailureReason | null`

**⛔ The privacy boundary does not move.** `lib/upload/parse-progress.ts` carries a name and a state and nothing else: no storage path, no recon code, no operator detail, no money. `detail` in particular can quote transcribed content, and `parsed_statements.detail` demonstrably holds a balance. The mapping runs server-side and emits a closed-set code; the sentences live in the component.

**The complete set of recon codes a failed file can carry**, read off the producers in `lib/bank-statements/pipeline.ts` and the gate unions in `lib/statement-parse/types.ts`:

| `reconCode` | Produced by | Maps to |
| --- | --- | --- |
| `missing_balances` | no previous/opening balance printed. Its own definition says "cannot reconcile, not failed" | `figures_missing` |
| `balance_mismatch` | the statement does not add up | `does_not_add_up` |
| `declared_unreadable` | the model declared a gap it could not read | `unreadable_pages` |
| `invalid_response` | the model's answer failed validation, `source_mismatch` included | `wrong_document` |
| `file_unavailable` | the stored file could not be read back | `generic` |
| `transport_failed` | the call to the model failed | `generic` |
| `null` or anything unrecognised | a failed row with no code, or a code added later | `generic` |

⚠️ **`figures_missing` is "we could not check this one", not "we could not read it".** That is the distinction the code already draws and the screen currently does not. Gabriel's twelve card statements are all this case: they were transcribed fine and simply do not print the figure the check needs.

- [ ] **Step 1: Write the failing mapping test**

```ts
describe("failureReasonFor", () => {
  it.each([
    ["missing_balances", "figures_missing"],
    ["balance_mismatch", "does_not_add_up"],
    ["declared_unreadable", "unreadable_pages"],
    ["invalid_response", "wrong_document"],
    ["file_unavailable", "generic"],
    ["transport_failed", "generic"],
  ])("maps %s to %s", (code, expected) => {
    expect(failureReasonFor(code)).toBe(expected);
  });

  it("falls back to generic for null", () => {
    expect(failureReasonFor(null)).toBe("generic");
  });

  it("falls back to generic for a code nobody has seen before", () => {
    // ⛔ THE POINT OF THE WHOLE MODULE. A recon code added upstream reaches the
    // customer as the safe sentence, never as itself.
    expect(failureReasonFor("some_new_internal_code")).toBe("generic");
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/upload/parse-failure-reason.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Write the mapping**

```ts
export type ParseFailureReason =
  | "unreadable_pages"
  | "figures_missing"
  | "does_not_add_up"
  | "wrong_document"
  | "generic";

const REASON_FOR: Record<string, ParseFailureReason> = {
  missing_balances: "figures_missing",
  balance_mismatch: "does_not_add_up",
  declared_unreadable: "unreadable_pages",
  invalid_response: "wrong_document",
  file_unavailable: "generic",
  transport_failed: "generic",
};

export function failureReasonFor(reconCode: string | null): ParseFailureReason {
  if (!reconCode) return "generic";
  return REASON_FOR[reconCode] ?? "generic";
}
```

- [ ] **Step 4: Carry it across the boundary**

Add `reason: ParseFailureReason | null` to `CustomerFileView` and compute it in `buildParseProgress`:

```ts
      reason:
        status?.kind === "failed" ? failureReasonFor(status.reconCode) : null,
```

Add the boundary test:

```ts
it("never lets a recon code or a detail cross the boundary", () => {
  const progress = buildParseProgress(
    [{ name: "jan.pdf" }],
    [{ kind: "failed", source: "credit_card", reconCode: "missing_balances", detail: "new balance 1540.70" }],
  );
  const serialised = JSON.stringify(progress);
  expect(serialised).not.toContain("missing_balances");
  expect(serialised).not.toContain("1540.70");
  expect(progress.files[0].reason).toBe("figures_missing");
});
```

- [ ] **Step 5: Render the sentence**

```tsx
const REASON_COPY: Record<ParseFailureReason, string> = {
  figures_missing:
    "This one does not show both a previous and a new balance, so we could not check it adds up. Please send the summary page too.",
  does_not_add_up:
    "The payments on this one do not add up to the balances shown, so a page may be missing.",
  unreadable_pages:
    "Some of the pages were too blurry to read. A clear PDF from your banking app works best.",
  wrong_document: "This does not look like a bank or credit card statement.",
  generic: "We could not read this one.",
};
```

Keep the existing "Send it again below" call to action alongside the sentence rather than replacing it. Add a test that an unreadable row renders its mapped sentence and a read row renders none.

⚠️ Copy check: no em dashes, and `npm run check:no-em-dash` covers `components/`.

- [ ] **Step 6: Say so on any surface that asks the subbie to confirm figures**

⛔ **This step is the reason Task 2 was allowed to ship partial proposals at all, and it is not optional.**

`lib/live-questions/case-proposals.ts` used to refuse a partial set outright, and its comment gave the reason: showing a customer merchant totals from an incomplete batch "would ask them to confirm spend that is understated ... **with nothing on the screen to say so**". Task 2 deliberately removed the refusal. This step removes the second half, so the sentence stops being true in the dangerous direction.

A subbie with good bank statements and failed card statements is now asked to confirm expenses with every card purchase missing. They must be told, on the screen where they are being asked, not only back on the review step.

- Surface a notice wherever proposals are confirmed while any family was blocked: it names how many documents could not be used, links back to the review step to send them again, and says plainly that the figures shown do not include them.
- Derive it from the verdict's `blocked` families, never from a count of failed files, so it cannot disagree with what was actually excluded.
- ⚠️ It must NOT state or imply a figure, an amount, or a shortfall. It says some documents are missing from the total, never how much. The privacy boundary and the "no money on this surface" rule both still hold.
- Copy must be plain and non-alarming: this is a recoverable state, and the subbie can still proceed if they choose.

Test: with one blocked family, the confirmation surface renders the notice and names the right count; with none, it renders nothing at all.

- [ ] **Step 7: Run everything touched, typecheck, lint, commit**

```bash
npm test -- lib/upload components/upload lib/live-questions && npm run typecheck && ./node_modules/.bin/biome check . && npm run check:no-em-dash
/usr/bin/git -C "$PWD" add lib/upload components/upload lib/live-questions
/usr/bin/git -C "$PWD" commit -m "feat(upload): tell a subbie why a document could not be used"
```

---

### Task 6: Documentation

**Files:**
- Modify: `CLAUDE.md`, `.claude/rules/document-intake.md`

- [ ] **Step 1: Correct the claims this branch falsifies**

`.claude/rules/document-intake.md` currently states the batch-wide rule as a design property: "An unreconciled statement cannot reach a downstream step". That stays true of the **statement**, and becomes false of the **batch**. Rewrite it to say exactly that, because the difference is the whole of this branch.

- [ ] **Step 1b: Record the four rulings this plan produced during execution**

These were decided while implementing and are not in the plan's original text. Each changed behaviour that a doc now describes wrongly.

- **Partial proposals reach the customer, deliberately.** `lib/live-questions/case-proposals.ts` no longer refuses a partial set. Any doc or comment saying it "never" shows partial proposals is false. State the compensating control in the same breath: `BlockedDocumentsNotice` is mounted on both question doors and is what makes the partial set honest. The two must be described together, because the behaviour without the notice is the thing the old comment correctly warned against.
- **The ops alert branches on its reason.** `"batch_partially_blocked"` is the one reason that does NOT precede a stop, and its SMS says the run continued. Any claim that the pipeline alert always means "stopped, go run it from /admin" is now wrong.
- **`chain: "partial"` exists** on the admin lead detail, distinct from `"held"`, and both are categorisable.
- **`ai_review` counts `categorize_proposals`, not `parsed_statements`.**

- [ ] **Step 2: Add the traps**

> - **Reading "a failed file blocks the batch" as still true**: it stopped being true on 15 Sep 2026. A family is usable when every one of ITS files reconciled and ITS chain joins, and a blocked family no longer discards a usable one. What did NOT change: no tolerance was introduced, no figure is derived, and `unparsed`/`no_file` still block batch-wide, because neither carries a `sourceType` to name a family with. **Do instead:** read `assessBatchForGrouping`'s verdict, which now carries both the usable `chains` and the `blocked` families.
>
> - **Counting `parsed_statements` to answer "has the AI finished?"**: the table carries a row for a FAILED parse too, so the count goes up when a document could not be read. That is what reported a subbie as being on the questions step while their statements were still being processed, with nothing to ask them. **Do instead:** count `categorize_proposals`, which exists only when the reading produced something, and keep `hasArtifact("ai_review")` pointed at it.
>
> - **Writing copy, for a customer or for an operator, that asserts more than the code established**: this branch produced four separate instances in six tasks, so it is the trap of this area rather than a one-off. A failed row's headline said "we couldn't read this one" above a sentence explaining we had read it fine and only needed the summary page. The `generic` reason blamed the document for `transport_failed` and `file_unavailable`, which are our own failures. `wrong_document` said "this is not a statement" when its recon code also fires on a malformed model response about a perfectly good one. The ops SMS said the pipeline had stopped for the one reason that does not precede a stop. Each reads as harmless wording; each sends a real person to do the wrong thing, and the customer-facing ones send them to re-upload a document that was never the problem. **Do instead:** for every sentence, name the exact state that produces it and check the sentence is true in ALL of them, not just the one you had in mind. Where a code covers several causes, say the narrower true thing ("we could not tell what this is") rather than the wider likely one.

- [ ] **Step 3: Commit**

```bash
npm run check:no-em-dash
/usr/bin/git -C "$PWD" add CLAUDE.md .claude/rules
/usr/bin/git -C "$PWD" commit -m "docs(pipeline): record per-family categorisation and the AI review artefact"
```

---

## Verification that this achieved its goal

1. **A mixed batch categorises its good half.** Upload statements where the bank family chains and the card family does not. Proposals are written, and they contain no card transaction.
2. **The subbie is told what happened.** The review surface names each unusable file with a sentence from the closed set, and the page source contains no recon code and no figure from `detail`.
3. **The rail holds still while reading.** With parses recorded and no proposals, `positionFromArtifacts` returns `ai_review`, not `questions`.
4. **Nothing was relaxed.** `git diff origin/develop -- lib/statement-parse/` must be **empty**: no gate, no prompt and no tolerance moved in this branch.
5. **Ops still hears about a partial run.** The stall alert fires for a batch with a blocked family even though categorisation proceeded.
6. **Full gauntlet.** `npm test`, `npm run typecheck`, `./node_modules/.bin/biome check .`, `npm run check:no-em-dash`, `npm run build`, judging the test run by `numFailedTestSuites`.

⚠️ **Gabriel's own fixtures will still produce nothing after this branch**, because his bank statements do not chain either. That is correct behaviour and must not be "fixed" by loosening the chain gate. Verifying point 1 needs a fixture set whose bank statements join end to end.
