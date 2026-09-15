# Stage 1: Close the Token-Free Journey Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** End the calculator at lead capture so that no screen after capture is reachable without an upload token.

**Architecture:** The calculator's step machine currently carries seven post-capture steps that rebuild from `sessionStorage` and a persisted `leadId`, with no token anywhere. We amputate them rather than guard them, then delete everything that becomes orphaned: two API routes, three components, one config flag and the whole resume-by-cookie door. The tokenised journey at `/upload/[token]` is untouched and becomes the only way to continue.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest, Biome, Cloudflare Workers via OpenNext.

**Spec:** `docs/superpowers/specs/2026-09-14-token-journey-flow-redesign-design.md` (Stage 1 in the "Delivery order" section)

## Global Constraints

- **Spelling: British English** in all prose, comments, commit messages and our own identifiers (`organise`, `categorise`, `behaviour`, `analyse`, `licence` as noun, `cancelled`). Never respell an external name: the `authorization` header, Biome's `organizeImports`, `unauthorized` as a wire code.
- **No em dashes in copy.** `npm run check:no-em-dash` fails the build. Scope is strings and JSX prose under `app/ components/ config/ emails/ lib/`, outside comments, excluding test files. En dashes are untouched and correct in ranges.
- **Never commit to `develop` or `main`.** A PreToolUse hook blocks it. Branch off `develop`, open a PR, squash-merge. The PR title is the Conventional Commit.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before every commit.
- **Node baseline** is `.nvmrc` (24.15.0). `npm ci` fails on Node 25 and leaves a stale `node_modules`, so checks then run green against old versions.
- **A fresh worktree needs `npm ci`** before `npm run build` will succeed.
- **Verify the test run properly.** A green-looking Vitest summary can hide a suite that never executed, because an import crash registers zero tests. Assert `numFailedTestSuites` via `--reporter=json`, not the printed pass count.
- **Do not use `rtk`-filtered output to judge a pass or fail.** It has printed "No errors found" for a `tsc` run with two real errors. Use `rtk proxy <cmd>` and trust exit codes.
- **In a worktree, git needs an absolute binary path** (`/usr/bin/git`), because the RTK hook rewrites `git` to `rtk git` and the worktree guard refuses it. `gh` is unaffected.

---

## Deliberate departures from the spec

Two, both discovered while sequencing. Neither changes the stage's goal.

1. **`captured` stays in resume storage.** The spec said to drop `captured`, `leadId` and `accountReady`. `leadId` and `accountReady` do go. `captured` stays because the fallback path (a lead saved, but provisioning returned no token) leaves the subbie on the capture step showing an acknowledgement; without a persisted `captured` flag a refresh returns them a blank capture form, they resubmit, and we create exactly the duplicate lead Stage 2 exists to prevent. It is a boolean carrying no PII and no credential.

2. **Two routes are deleted, not hardened.** The spec said to close `/api/case/progress` and `/api/upload/parse-status` to bare lead ids. Investigation showed `/api/case/progress` has exactly one caller, `JourneyRailClient`, whose `leadId` is always null once the calculator ends at capture. So the route is deleted outright. `/api/upload/parse-status` keeps its token branch (used by `/upload/[token]`) and loses only its `leadId` branch. Deleting beats hardening.

## Known consequence to accept

Deleting the post-capture steps removes the only producers of seven analytics events: `file_help_opened`, `hmrc_box_guide_opened`, `prepared_return_opened`, `file_help_send_statements`, `filing_route_chosen`, `account_prompt_shown` and `account_prompt_clicked`.

The last two matter operationally: `lib/analytics/signup-batch.ts` documents them as the signup-gate funnel, and the `read:signup-batch` ops script reads them. **After this stage that script sees no new rows.** This is correct rather than accidental, because the screen those events measured no longer exists, and Stage 2's "we have sent your link" screen is its replacement. Leave the event names defined in `lib/analytics/track.ts`; only the producers go.

---

## File Structure

**Modified**
- `components/Calculator.tsx`: loses every post-capture branch; gains a capture acknowledgement rendering
- `lib/calculator/steps.ts`: `CALC_STEPS` drops to five; `PANE_PARAM` and `parsePane` go, `PREPARE_PANES` and `PreparePane` stay
- `lib/calculator/resume.ts`: storage v3; `clampStep` and `ResumeContext` shrink
- `lib/calculator/use-step-url.ts`: pane plumbing and the `canLeave` veto go
- `lib/journey/stations.ts`: `positionFromStep` loses seven arms
- `components/journey/JourneyRailClient.tsx`: loses the fetch and the `leadId` prop
- `components/upload/ParseProgressList.tsx`: props narrow to `{ token: string }`
- `app/api/upload/parse-status/route.ts`: loses the `leadId` branch

**Deleted**
- `components/calculator/steps/DoneStep.tsx` (+ test)
- `components/file-help/FileHelpIntro.tsx`
- `components/file-help/HmrcBoxGuide.tsx` (+ test)
- `config/self-reported-filing.ts` (+ test if present)
- `app/api/case/progress/route.ts` (+ test)
- `app/upload/resume/route.ts` (+ test)
- `app/api/upload/resume-target/route.ts` (+ test)
- `lib/upload/resume-target.ts` (+ test)

**Kept, despite touching deleted steps.** Do not delete these:
`components/file-help/PrepareReturnForm.tsx`, `components/file-help/ReturnReady.tsx`, `components/file-help/CopyFigureButton.tsx`, `components/file-help/fields/*`, `components/declaration/DeclarationGate.tsx`, `components/cis-documents/CisStatementUploadForm.tsx`, `components/bank-statements/StatementUploadForm.tsx`, `components/upload/NextStepsPanel.tsx`, `components/journey/JourneyRail.tsx`. Each is reached by the dashboard or by `/upload/[token]`.

---

### Task 1: Capture acknowledges in place

The fallback where `provisionCapturedLead` returns a lead id but no token currently calls `setStep("cis")`. That destination is about to disappear, so give it an explicit one first. This task is deliberately first: it must be green before anything is deleted.

**Files:**
- Modify: `components/Calculator.tsx` (the `onCaptured` handler, around `:663-708`)
- Test: `components/Calculator.test.tsx`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: the calculator renders an acknowledgement when `step === "capture" && captured === true`. Task 2 and Task 5 both rely on `captured` remaining in component state and in resume storage.

- [ ] **Step 1: Write the failing test**

There is no MSW in this repo. Tests stub the global with
`vi.stubGlobal("fetch", vi.fn())`, and `components/Calculator.test.tsx:818`
already has a helper, `captureThenCisStep`, that drives a real capture returning
a lead id and **no** token, which is exactly this fallback.

**Rename it to `captureWithoutToken` and keep only its capture half** (everything
up to and including the submit click, returning `fetchMock`). Do not delete it in
Task 3; only the "then walk to the cis step" usage goes.

```tsx
it("acknowledges in place when capture returns a lead but no token", async () => {
  // provisionCapturedLead is best-effort and never throws, so a GoTrue outage
  // saves the lead, mints no token and still answers 201. The subbie must not be
  // moved to a step that is about to stop existing, and must not be shown the
  // form again: a second submit would create a second lead.
  const replace = vi.fn();
  vi.stubGlobal("location", { ...window.location, replace });

  await captureWithoutToken();

  expect(
    await screen.findByText(/we have got your details/i),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText("Full name")).not.toBeInTheDocument();
  expect(replace).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `npx vitest run components/Calculator.test.tsx -t "acknowledges in place"`
Expected: FAIL. The current code calls `setStep("cis")`, so the CIS statement upload form renders and the acknowledgement text is never found.

Note: the PostToolUse quality hook typechecks every `.ts` edit, so you cannot sit in a red state between steps. Use the hook's error as the "verify it fails" evidence when it fires before you can run Vitest.

- [ ] **Step 3: Implement the acknowledgement**

In `onCaptured`, replace the two fallback lines (`if (id) setStep("cis"); else goToDone(...)`) with a single destination that does not move step:

```tsx
// NO STEP CHANGE. The lead is saved, so there is nothing more to ask and
// nothing to move to: the post-capture steps are gone, and the token page is
// unreachable without the token this branch did not get. Staying on "capture"
// and swapping the form for an acknowledgement is the honest ending, and
// `captured` (persisted) makes it survive a reload so a refresh cannot produce
// a second lead from the same form.
setCaptured(true);
setLeadId(id || null);
setAccountReady(account);
```

Then, where the `capture` step renders, branch on `captured`:

```tsx
{step === "capture" &&
  (captured ? (
    <CaptureAcknowledgement />
  ) : (
    <CaptureStep {...captureProps} />
  ))}
```

Add the acknowledgement as a small local component in the same file. Copy, watching the em dash rule:

```tsx
/** The ending for a capture that saved a lead but could not mint an upload link. */
function CaptureAcknowledgement() {
  return (
    <Card className="p-6">
      <h2 className="text-xl font-semibold">We have got your details</h2>
      <p className="mt-2 text-muted-foreground">
        Thanks. We will be in touch shortly with a link to send us your
        documents. There is nothing else you need to do right now.
      </p>
    </Card>
  );
}
```

- [ ] **Step 4: Run the test and verify it passes**

Run: `npx vitest run components/Calculator.test.tsx -t "acknowledges in place"`
Expected: PASS.

- [ ] **Step 5: Verify the happy path is untouched**

Run: `npx vitest run components/Calculator.test.tsx test/capture-replaces-history.test.ts`
Expected: PASS. `capture-replaces-history.test.ts` greps `Calculator.tsx` for the `window.location.replace` shape, so confirm that substring survived the edit.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git add components/Calculator.tsx components/Calculator.test.tsx
/usr/bin/git commit -m "fix(calculator): acknowledge a tokenless capture in place"
```

---

### Task 2: `clampStep` refuses every post-capture step

This is the security fix, and it lands before any deletion so the door is shut even if later tasks stall.

**Files:**
- Modify: `lib/calculator/resume.ts:312-404` (`clampStep`)
- Test: `lib/calculator/clamp-step.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `clampStep(requested: Step, ctx: ResumeContext): Step` now returns only `"input" | "result" | "vat" | "region" | "capture"`. Task 4 relies on this when it narrows the `Step` union.

- [ ] **Step 1: Write the failing test**

```ts
const POST_CAPTURE = [
  "cis", "upload", "done", "file_help", "box_guide", "declaration", "prepare_return",
] as const satisfies readonly Step[];

it.each(POST_CAPTURE)("never restores %s from a URL", (requested) => {
  for (const ctx of ALL_CONTEXTS) {
    // Nothing after capture may be rebuilt from sessionStorage plus a query
    // parameter: those screens live behind the upload token now.
    expect(POST_CAPTURE).not.toContain(clampStep(requested, ctx));
  }
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `npx vitest run lib/calculator/clamp-step.test.ts -t "never restores"`
Expected: FAIL. `clampStep("done", ctx)` currently returns `"done"`.

- [ ] **Step 3: Replace the body of `clampStep`**

```ts
export function clampStep(requested: Step, ctx: ResumeContext): Step {
  // Where the flow starts, and where "edit my numbers" returns to.
  if (requested === "input") return "input";

  // The floor. With no rebuildable estimate the only screens the live flow could
  // be showing are one of the two out-of-scope gates or the input form. They are
  // mutually exclusive by construction: estimateFrom returns at most one kind and
  // checks region first.
  const floor: Step =
    ctx.outcome.kind === "vat"
      ? "vat"
      : ctx.outcome.kind === "region"
        ? "region"
        : "input";

  // A gate token is honest only when the rebuilt figures were gated by THAT gate.
  // Both go to `floor` rather than being honoured, which stops a hand-edited
  // ?step=region showing the "we do not cover Scotland" screen to a rest-of-UK
  // subbie, and stops a stale ?step=vat surviving a region switch.
  if (requested === "vat" || requested === "region") return floor;
  if (ctx.outcome.kind !== "estimate") return floor;

  // An estimate exists, so both remaining steps are legitimate. "capture" renders
  // the acknowledgement rather than the form when the session already captured,
  // which is the component's decision, not this one's.
  return requested;
}
```

Note for the implementer: at this point the function still receives the old `ResumeContext`. The unused fields are removed in Task 4, not here, so this task stays green on its own.

- [ ] **Step 4: Run the tests and verify they pass**

Run: `npx vitest run lib/calculator/clamp-step.test.ts`
Expected: PASS. Existing assertions that a post-capture token restores to itself will fail; delete those cases, and remove the `REACHABLE_STEPS` entries for the seven deleted steps.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add lib/calculator/resume.ts lib/calculator/clamp-step.test.ts
/usr/bin/git commit -m "fix(calculator): refuse to restore any step past capture"
```

---

### Task 3: Amputate the calculator's post-capture UI

**Files:**
- Modify: `components/Calculator.tsx`
- Test: `components/Calculator.test.tsx`

**Interfaces:**
- Consumes: the acknowledgement from Task 1.
- Produces: `Calculator.tsx` imports none of `DoneStep`, `FileHelpIntro`, `HmrcBoxGuide`, `DeclarationGate`, `PrepareReturnForm`, `CisStatementUploadForm`, `StatementUploadForm`, `ParseProgressList`. Tasks 6, 7 and 8 rely on those import sites being gone.

- [ ] **Step 1: Delete the step branches**

Remove every JSX block for `cis`, `upload`, `done`, `file_help`, `box_guide`, `declaration` and `prepare_return`, and the handlers that reached them: `goToDone`, `sendSignInLink`, `firedFilingRoutesRef`, the account-prompt refs, and the `onFileHelp` / `onShowBoxGuide` / `onSendStatements` / `onPrepareReturn` / `onConfirmed` callbacks.

- [ ] **Step 2: Stop feeding the rail a lead id**

`JourneyRailClient` renders above the step switch and stays. Pre-capture there is no lead, so pass null and keep the rail running on the step alone, which is what its own docblock describes as the pre-capture behaviour:

```tsx
<JourneyRailClient leadId={null} step={step} formReachable={paperPostEnabled} />
```

Keep the `paperPostEnabled` prop. It still feeds `formReachable`, so the prop chain from `app/[slug]/page.tsx` must not be removed.

- [ ] **Step 3: Remove the orphaned imports and state**

Delete the imports listed under Interfaces above, plus `SELF_REPORTED_FILING_OPEN`, `LEAVE_PREPARE_RETURN_WARNING` and `SignInLinkState`. Delete the `signInLinkState`, `accountReady` and `leadId` state hooks only if nothing else reads them; `captured` stays.

- [ ] **Step 4: Run the tests and fix the suite**

Run: `npx vitest run components/Calculator.test.tsx`
Expected: FAIL initially. Delete these, which exercise screens that no longer exist: the `describe.skipIf(!SELF_REPORTED_FILING_OPEN)("Calculator — filing_route_chosen", ...)` block, the helper `captureThenSkipToDone` and every test using it, the `it.each([["cis"],["upload"]])` case, the `file_help` `onSendStatements` case, `pressSignInLink` and the sign-in-link suite, and the `account_prompt_shown` / `account_prompt_clicked` suites.

**Keep `captureWithoutToken`** (renamed from `captureThenCisStep` in Task 1). It drives the capture itself, which is still the behaviour under test.

Watch one false positive while pruning: the `"cis"` at `components/Calculator.test.tsx:142` is the **figures field**, not the step. Leave it alone.

- [ ] **Step 5: Verify the whole suite, properly**

Run: `npx vitest run --reporter=json --outputFile=/tmp/vitest-stage1.json`
Expected: `numFailedTests` is 0 **and** `numFailedTestSuites` is 0. Check the second explicitly: an import crash registers zero tests and still prints green.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git add components/Calculator.tsx components/Calculator.test.tsx
/usr/bin/git commit -m "refactor(calculator): end the flow at capture"
```

---

### Task 4: Narrow the `Step` union

The compiler now does the work of finding every straggler.

**Files:**
- Modify: `lib/calculator/steps.ts:33-49`, `lib/calculator/use-step-url.ts`, `lib/journey/stations.ts:292-314`, `lib/calculator/resume.ts:291-300`
- Test: `lib/calculator/steps.test.ts`, `lib/calculator/use-step-url.test.tsx`, `lib/journey/stations.test.ts`, `components/journey/JourneyRailClient.test.tsx`

**Interfaces:**
- Consumes: Task 3's amputation.
- Produces: `type Step = "input" | "result" | "vat" | "region" | "capture"`. `ResumeContext` becomes `{ outcome: EstimateOutcome }`. `useStepUrl(getContext)` returns `{ step, setStep, restore }` with no `pane` or `setPane`.

- [ ] **Step 1: Narrow the vocabulary**

```ts
export const CALC_STEPS = [
  "input",
  "result",
  "vat",
  "region",
  "capture",
] as const;
```

Delete `PANE_PARAM` and `parsePane`. **Keep `PREPARE_PANES` and `PreparePane`**: the type is imported by `components/file-help/PrepareReturnForm.tsx:93` and `components/dashboard/PreparedReturnFlow.tsx:8`, both of which survive on the dashboard. Only the URL plumbing goes.

- [ ] **Step 2: Simplify `useStepUrl`**

Remove `pane`, `setPane`, `requestedPane`, the `pane` argument to `stepUrl`, and the `canLeave` parameter with its popstate veto branch. The popstate handler reduces to: re-read the parameter, clamp it, apply it.

- [ ] **Step 3: Shrink `ResumeContext`**

```ts
export interface ResumeContext {
  /** What the stored figures support: nothing, either out-of-scope gate, or an estimate. */
  outcome: EstimateOutcome;
}
```

`captured`, `hasLeadId` and `paperPostEnabled` all go: `clampStep` no longer reads any of them. Update the call site in `Calculator.tsx` to build the one-field context.

- [ ] **Step 4: Fix `positionFromStep`**

It is an exhaustive `switch` over `Step`, so seven arms are now compile errors. Reduce it to:

```ts
export function positionFromStep(step: Step): JourneyStation | null {
  switch (step) {
    case "input":
    case "result":
    // Capture is the end of the estimate rather than a station of its own.
    case "capture":
      return "estimate";
    // The out-of-scope gates are dead ends rather than stops on the line, and a
    // rail suggesting there is more to come is the opposite of what they say.
    case "vat":
    case "region":
      return null;
  }
}
```

- [ ] **Step 5: Run typecheck and fix every error**

Run: `rtk proxy npm run typecheck`
Expected: exit 0. Trust the exit code, not any summary line. Do not run this alongside a backgrounded `next build`: `tsc` reads `.next/types` mid-write and invents errors.

- [ ] **Step 6: Update the affected tests**

`lib/calculator/steps.test.ts` asserts `CALC_STEPS.length === 12` and `parseStep("cis")`; both change. `lib/journey/stations.test.ts` has `positionFromStep` assertions for the seven removed steps at `:137-154` plus a persona table at `:352`. `components/journey/JourneyRailClient.test.tsx` renders `step="done"` at `:47`, `:62` and `:73`; use `"capture"`. `lib/calculator/use-step-url.test.tsx` loses its whole pane and popstate-veto suite.

- [ ] **Step 7: Run the full suite and commit**

Run: `npx vitest run --reporter=json --outputFile=/tmp/vitest-stage1.json`
Expected: `numFailedTests` and `numFailedTestSuites` both 0.

```bash
/usr/bin/git add lib components/journey
/usr/bin/git commit -m "refactor(calculator): narrow the step union to the estimate"
```

---

### Task 5: Resume storage v3

**Files:**
- Modify: `lib/calculator/resume.ts:47` and the schema at `:66-137`
- Test: `lib/calculator/resume.test.ts`

**Interfaces:**
- Consumes: Task 4's `ResumeContext`.
- Produces: `RESUME_STORAGE_KEY = "qb_calc_v3"`; `ResumeState` keeps `v`, `slug`, `figures`, `taxYear`, `region`, `showAdvanced`, `captured` and drops `leadId` and `accountReady`.

- [ ] **Step 1: Write the failing test**

```ts
it("persists no lead handle", () => {
  writeResumeState(sampleState());
  const stored = JSON.parse(window.sessionStorage.getItem(RESUME_STORAGE_KEY)!);
  // The lead id was the credential that unlocked the token-free journey. It must
  // not be in web storage at all, not merely unused.
  expect(Object.keys(stored)).not.toContain("leadId");
  expect(Object.keys(stored)).not.toContain("accountReady");
  expect(Object.keys(stored)).toContain("captured");
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `npx vitest run lib/calculator/resume.test.ts -t "persists no lead handle"`
Expected: FAIL. Both keys are currently written.

- [ ] **Step 3: Bump the key and the schema**

```ts
/**
 * ⚠️ BUMPED v2 → v3 ON 2026-09-14. `leadId` and `accountReady` are gone: the
 * calculator ends at capture, so nothing downstream of it runs in this browser,
 * and the lead id was the handle that let /api/case/progress and
 * /api/upload/parse-status answer without a token. `captured` stays, so a reload
 * after a tokenless capture shows the acknowledgement rather than a blank form
 * that would produce a second lead.
 *
 * A stale v2 payload is never read: it is orphaned and dies with the tab.
 */
export const RESUME_STORAGE_KEY = "qb_calc_v3";
```

Set the literal to `z.literal(3)` and delete the `leadId` and `accountReady` fields.

- [ ] **Step 4: Run the tests and verify they pass**

Run: `npx vitest run lib/calculator/resume.test.ts`
Expected: PASS. The existing assertion on the written key set names the allow-list, so update it in the same edit.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add lib/calculator/resume.ts lib/calculator/resume.test.ts
/usr/bin/git commit -m "refactor(calculator): drop the lead handle from resume storage"
```

---

### Task 6: Delete the orphaned components and flag

**Files:**
- Delete: `components/calculator/steps/DoneStep.tsx`, `components/calculator/steps/DoneStep.test.tsx`, `components/file-help/FileHelpIntro.tsx`, `components/file-help/HmrcBoxGuide.tsx`, `components/file-help/HmrcBoxGuide.test.tsx`, `config/self-reported-filing.ts`
- Modify: `components/file-help/PrepareReturnForm.tsx:318` (remove the now-unused `LEAVE_PREPARE_RETURN_WARNING` export)

- [ ] **Step 1: Confirm each file is genuinely orphaned before deleting**

Run: `rtk proxy grep -rn "DoneStep\|FileHelpIntro\|HmrcBoxGuide\|SELF_REPORTED_FILING_OPEN\|LEAVE_PREPARE_RETURN_WARNING" app components lib config --include="*.ts" --include="*.tsx"`
Expected: hits only inside the files being deleted, and inside their own tests. Any other hit means stop and re-check.

- [ ] **Step 2: Delete them**

```bash
/usr/bin/git rm components/calculator/steps/DoneStep.tsx components/calculator/steps/DoneStep.test.tsx components/file-help/FileHelpIntro.tsx components/file-help/HmrcBoxGuide.tsx components/file-help/HmrcBoxGuide.test.tsx config/self-reported-filing.ts
```

Do **not** delete `PrepareReturnForm.tsx`, `ReturnReady.tsx`, `CopyFigureButton.tsx`, `DeclarationGate.tsx`, `CisStatementUploadForm.tsx` or `StatementUploadForm.tsx`. Each is reached by the dashboard or by `/upload/[token]`.

- [ ] **Step 3: Verify and commit**

Run: `rtk proxy npm run typecheck`
Expected: exit 0.

```bash
/usr/bin/git commit -m "chore(calculator): delete the components the estimate no longer reaches"
```

---

### Task 7: Delete `/api/case/progress` and the rail's fetch

**Files:**
- Delete: `app/api/case/progress/route.ts`, `app/api/case/progress/route.test.ts`
- Modify: `components/journey/JourneyRailClient.tsx`
- Test: `components/journey/JourneyRailClient.test.tsx`

**Interfaces:**
- Consumes: Task 3, which stopped passing `leadId`.
- Produces: `JourneyRailClient({ step, formReachable })`, a pure step-driven rail with no network call.

- [ ] **Step 1: Write the failing test**

```tsx
it("never calls the network", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  render(<JourneyRailClient step="capture" formReachable={false} />);
  // Pre-capture there is no lead, and after capture the subbie is on the token
  // page. There is nothing for this rail to fetch, and the route it used to call
  // answered on a lead id alone.
  expect(fetchSpy).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `npx vitest run components/journey/JourneyRailClient.test.tsx -t "never calls the network"`
Expected: FAIL to compile, because `leadId` is still a required prop.

- [ ] **Step 3: Strip the component**

Remove the `leadId` prop, the `useEffect`, the `Presence` interface, `artifactsFrom`, and the `knowledge` state. The rail renders from `positionFromStep(step)` alone, with `journeyStationsFrom({ kind: "no_lead" }, position, { formReachable })`.

- [ ] **Step 4: Delete the route**

```bash
/usr/bin/git rm app/api/case/progress/route.ts app/api/case/progress/route.test.ts
```

- [ ] **Step 5: Verify and commit**

Run: `npx vitest run components/journey/JourneyRailClient.test.tsx` then `rtk proxy npm run typecheck`
Expected: both pass.

```bash
/usr/bin/git commit -m "refactor(journey): draw the calculator rail without a network call"
```

---

### Task 8: Narrow parse progress to token only

**Files:**
- Modify: `components/upload/ParseProgressList.tsx:83` and `:142`, `:163`, `:210`
- Modify: `app/api/upload/parse-status/route.ts:121-128`
- Test: `components/upload/ParseProgressList.test.tsx`, `app/api/upload/parse-status/route.test.ts`

**Interfaces:**
- Consumes: Task 3, which removed both `leadId` call sites.
- Produces: `ParseProgressList({ token }: { token: string })`. The route accepts `{ token }` only.

- [ ] **Step 1: Write the failing route test**

```ts
it("refuses a bare lead id", async () => {
  const response = await POST(
    new Request("https://quibo.co.uk/api/upload/parse-status", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ leadId: "00000000-0000-4000-8000-000000000000" }),
    }),
  );
  // A lead id is not a credential. It used to survive in sessionStorage, which is
  // how a previous session stayed readable with no token in the URL.
  const body = await response.json();
  expect(body.progress).toBeNull();
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `npx vitest run app/api/upload/parse-status/route.test.ts -t "refuses a bare lead id"`
Expected: FAIL. The route currently resolves the lead and returns its progress.

- [ ] **Step 3: Remove the `leadId` branch from the route**

Read only `token` from the body. Keep the non-enumerating posture exactly as it is: an unknown, expired or revoked token still returns `{ ok: true, progress: null }`, so the new refusal is indistinguishable from every existing one.

- [ ] **Step 4: Narrow the component's props**

```ts
/**
 * The credential this list runs on. A token and nothing else: the `leadId` arm
 * was the calculator's, and the calculator no longer has a screen past capture.
 */
export type ParseProgressCredential = { token: string };
```

Simplify `:142` to read the token directly and `:163` to serialise `{ token }`.

- [ ] **Step 5: Update the component tests**

The five renders passing `leadId` (`:268`, `:282`, `:296`, `:552`, `:709`) must go; `:706` cites the calculator's ending as its justification and is now stale.

- [ ] **Step 6: Verify and commit**

Run: `npx vitest run components/upload/ParseProgressList.test.tsx app/api/upload/parse-status/route.test.ts`
Expected: PASS.

```bash
/usr/bin/git add components/upload app/api/upload/parse-status
/usr/bin/git commit -m "fix(upload): read parse progress from a token only"
```

---

### Task 9: Retire the resume door

Its only client was `DoneStep`, deleted in Task 6, and its proof depended on the `leadId` removed in Task 5.

**Files:**
- Delete: `app/upload/resume/route.ts`, `app/upload/resume/route.test.ts`, `app/api/upload/resume-target/route.ts`, `app/api/upload/resume-target/route.test.ts`, `lib/upload/resume-target.ts`, `lib/upload/resume-target.test.ts`

- [ ] **Step 1: Confirm nothing references them**

Run: `rtk proxy grep -rn "resume-target\|upload/resume" app components lib --include="*.ts" --include="*.tsx"`
Expected: hits only inside the six files being deleted.

- [ ] **Step 2: Delete them**

```bash
/usr/bin/git rm app/upload/resume/route.ts app/upload/resume/route.test.ts app/api/upload/resume-target/route.ts app/api/upload/resume-target/route.test.ts lib/upload/resume-target.ts lib/upload/resume-target.test.ts
```

- [ ] **Step 3: Verify and commit**

Run: `rtk proxy npm run typecheck`
Expected: exit 0.

```bash
/usr/bin/git commit -m "chore(upload): retire the cookie-based resume door"
```

---

### Task 10: Update the documentation the change invalidates

**Files:**
- Modify: `CLAUDE.md`, `.claude/rules/calculator.md`, `docs/corrections-log.md`

- [ ] **Step 1: Correct `.claude/rules/calculator.md`**

Three of its four traps describe machinery this stage deletes: the `"cis"` step binding, the `prepare_return` clamp invariant, and the `useStepUrl` popstate and pane handling. Replace them with the one trap that now matters, in the file's existing Trap → why it silently breaks → do instead shape:

> **Re-adding a step after `capture`** — the calculator ends at the estimate, and every screen past capture lives behind the upload token. A new post-capture step would be rebuildable from `sessionStorage` and a `?step=` parameter with no token anywhere, which is the exact leak Stage 1 closed. **Do instead:** add the step to the tokenised journey under `/upload/[token]`, where position is derived from artefacts server-side.

- [ ] **Step 2: Correct `CLAUDE.md`**

The Document Intake section describes the calculator's in-flow `"cis"` step and the `"declaration"` step as mounted in the calculator. Both are now token-only. Note also that `AUTO_PIPELINE_ENABLED` is set in both wrangler environments, which `.claude/rules/document-intake.md` currently contradicts.

- [ ] **Step 3: Add a corrections-log entry**

Record that `account_prompt_shown` and `account_prompt_clicked` have no producer after this stage, so `read:signup-batch` returns no new rows until Stage 2 re-instruments the equivalent screen.

- [ ] **Step 4: Run the full gauntlet**

```bash
npm test
rtk proxy npm run typecheck
npm run lint
npm run check:no-em-dash
npm run build
```

Expected: all exit 0. `npm run build` needs `npm ci` first in a fresh worktree.

- [ ] **Step 5: Commit and open the PR**

```bash
/usr/bin/git add CLAUDE.md .claude/rules/calculator.md docs/corrections-log.md
/usr/bin/git commit -m "docs: record that the calculator ends at capture"
```

Open the PR into `develop` with a Conventional Commit title, since it becomes the squashed commit message:

`refactor(calculator): end the journey at capture so nothing past it is reachable without a token`

---

## Verification that the stage achieved its goal

Manual, after the PR is green. These are the acceptance checks a reviewer should run.

- [ ] Run the calculator to the estimate, capture a lead, and confirm the browser lands on `/upload/<token>`.
- [ ] Press Back. Confirm you land on the estimate screen, not a post-capture screen.
- [ ] With the tab still open, visit the trade page again and confirm no post-capture screen is restored.
- [ ] Hand-edit the URL to `?step=done`, `?step=cis`, `?step=upload` and `?step=prepare_return` in turn. Each must land on the estimate or the input form, and the parameter must be stripped from the address bar.
- [ ] Confirm `sessionStorage` holds `qb_calc_v3` and that its value contains no `leadId`.
- [ ] POST a valid lead id to `/api/upload/parse-status` and confirm `progress` is null.
- [ ] Confirm `/api/case/progress`, `/upload/resume` and `/api/upload/resume-target` all 404.
