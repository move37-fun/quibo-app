# Stage 2: One Lead Per Email Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One `leads` row per email address, and a returning subbie gets the link to their existing tokenised journey sent to the mobile on file.

**Architecture:** `POST /api/leads` gains a lookup before its insert. An unknown address behaves exactly as today. A known address inserts nothing, resolves that lead's live token (or mints a fresh one on the same lead), and sends the link over the Twilio path that already delivers this credential. The capture screen reports a masked destination instead of redirecting.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest, Biome, Supabase, Twilio, Cloudflare Workers via OpenNext.

**Spec:** `docs/superpowers/specs/2026-09-14-token-journey-flow-redesign-design.md` (Stage 2 in "Delivery order"; the delivery channel was amended on 2026-09-15 and the amendment is binding over the original text)

## Global Constraints

- **British English** in prose, comments, commit messages and our own identifiers. Never respell an external name (the `authorization` header, Biome's `organizeImports`).
- **No em dashes in user-facing copy.** `npm run check:no-em-dash` fails the build: strings and JSX prose under `app/ components/ config/ emails/ lib/`, outside comments, excluding test files.
- **Never commit to `develop` or `main`.** A PreToolUse hook blocks it. Branch, PR, squash-merge; the PR title is the Conventional Commit.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint`. Judge the run by `numFailedTestSuites` as well as failed tests: a suite that crashes on import registers zero tests and still prints green.
- **Use the LOCAL biome binary** (`./node_modules/.bin/biome`). `npx biome` fails under this shell's wrapper.
- **In a worktree, git needs an absolute binary path** (`/usr/bin/git`); `gh` is unaffected.
- **Migrations:** this repo's `supabase` MCP server targets the TEST project. Never apply schema work against `supabase-live`, which is `--read-only` by design.

---

## The five traps this stage can produce

Each is a real failure mode, not a style note. Every task's steps assume them.

1. **Firing `lead_captured` or the Meta Pixel `Lead` event on the returning branch.** No lead was created. Firing them double-counts one subbie as two conversions, corrupts ad-bid optimisation and inflates reported CPA. `CaptureStep` currently fires both whenever `result.ok` is true, which the returning branch also is.
2. **Letting the WhatsApp consent guard block an SMS.** `whatsAppSendAllowed` refuses only an explicit `false`, and a recorded decline on any matched row wins. That guard is WhatsApp-only. CLAUDE.md states it directly: a WhatsApp refusal must never block an SMS.
3. **Making a throttled response distinguishable from a sent one.** `/api/upload/sign-in-link` returns the identical success body when throttled, deliberately, because a distinct response is an oracle. The returning branch is reachable by anyone with a guessed email, so the same rule binds.
4. **Reusing `leads.last_sign_in_link_sent_at`.** It means "when we last sent a magic link". Throttling a different message on it makes both names lie and lets one message type silently suppress the other.
5. **Matching the email with `eq`, or with an unescaped `ilike` pattern.** Stored casing is inconsistent: only the cohort importer lower-cases, `/api/leads` and the lead-form path merely trim. `findAdoptableCases` already solved this with `ilike` plus `escapeForIlike`; an unescaped pattern lets `%` or `_` in an address widen the match to other people's leads.

---

## File Structure

**Created**
- `supabase/migrations/<timestamp>_leads_return_link_throttle.sql`: the throttle column
- `lib/leads/return-link.ts`: resolve-or-mint the token, build the link, send it, report a masked destination
- `lib/leads/return-link.test.ts`

**Modified**
- `lib/leads/store.ts`: `findLeadByEmail`, `lastReturnLinkSentAt`, `recordReturnLinkSent` on both the Supabase and memory stores
- `app/api/leads/route.ts`: accept `monthlyPay`; the returning branch
- `components/calculator/steps/CaptureStep.tsx`: send `monthlyPay`; do not fire conversions on the returning branch
- `components/Calculator.tsx`: render the "we have sent your link" outcome

---

### Task 1: Persist the calculator's monthly figure

Independent of the rest, and shippable alone. Today every web-captured lead has `declared_monthly_pay` NULL, so `/estimate/[token]` has nothing to show them and the link chooser in Task 4 has nothing to choose on.

**Files:**
- Modify: `app/api/leads/route.ts`, `components/calculator/steps/CaptureStep.tsx`
- Test: `app/api/leads/route.test.ts`, `components/calculator/steps/CaptureStep.test.tsx`

**Interfaces:**
- Consumes: nothing.
- Produces: `POST /api/leads` accepts an optional `monthlyPay` string and persists it as `Lead.declaredMonthlyPay`. Task 4 reads it to choose between the estimate and upload links.

- [ ] **Step 1: Write the failing route test**

```ts
it("persists the monthly figure the calculator collected", async () => {
  const saved = vi.fn().mockResolvedValue({ ok: true, id: "lead-1" });
  // The figure is pay as received, net of CIS, for ONE month. The engine's
  // gross-up happens client-side; the column stores exactly what was typed.
  await POST(leadRequest({ monthlyPay: "3,000" }));
  expect(saved.mock.calls[0][0].declaredMonthlyPay).toBe(3000);
});

it("rejects a monthly figure that is not a positive money value", async () => {
  await POST(leadRequest({ monthlyPay: "0" }));
  expect(saved).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `npx vitest run app/api/leads/route.test.ts -t "monthly figure"`
Expected: FAIL. The route never reads `monthlyPay` today.

- [ ] **Step 3: Implement**

Parse with the same helper the lead-form route uses (`parsedMonthlyPay` in `app/api/leads/from-lead-form/route.ts`) rather than a second parser, so the two capture paths cannot disagree about what a valid figure is. Absent is valid and stays NULL; present-but-invalid is a 400, because a figure we silently drop is one the estimate page will later ask for again.

- [ ] **Step 4: Send it from the capture form**

`CaptureStep` posts the body at roughly `:181-203`. Add `monthlyPay`, sourced from the same state the estimate was computed from. Do NOT add it to `resume.ts`'s persisted allow-list: it is already there as `figures.monthlyPay`.

- [ ] **Step 5: Verify and commit**

Run: `npx vitest run app/api/leads components/calculator/steps/CaptureStep.test.tsx` then `npx tsc --noEmit`

```bash
/usr/bin/git add app/api/leads components/calculator/steps/CaptureStep.tsx
/usr/bin/git commit -m "feat(leads): keep the monthly figure the calculator collected"
```

---

### Task 2: The throttle column

**Files:**
- Create: `supabase/migrations/<timestamp>_leads_return_link_throttle.sql`
- Modify: `lib/leads/store.ts`
- Test: `lib/leads/store.test.ts`

**Interfaces:**
- Produces: `LeadStore.lastReturnLinkSentAt(leadId: string): Promise<string | null>` and `LeadStore.recordReturnLinkSent(leadId: string): Promise<void>`, on both implementations. Task 4 consumes both.

- [ ] **Step 1: Write the migration**

Add `leads.last_return_link_sent_at timestamptz` (nullable, no backfill, no default). Model the file on `supabase/migrations/20260910120000_leads_sign_in_link_throttle.sql`, including its two header warnings, which apply identically here: the column is written AFTER a successful send and never before, and NULL means never sent, which reads as "may send".

State in the header why this is a separate column from `last_sign_in_link_sent_at` rather than a reuse: that one means "when we last sent a magic link", and sharing it would let either message type silently suppress the other.

- [ ] **Step 2: Add the store accessors**

Mirror `lastSignInLinkSentAt` / `recordSignInLinkSent` exactly, including their failure posture: a read error returns null, which permits the send, because refusing to send on a read error would strand a returning subbie over a transient database fault. The write is self-swallowing and logs only.

- [ ] **Step 3: Verify and commit**

Run: `npx vitest run lib/leads/store.test.ts` then `npx tsc --noEmit`

```bash
/usr/bin/git add supabase/migrations lib/leads/store.ts lib/leads/store.test.ts
/usr/bin/git commit -m "feat(leads): add a throttle column for the return link"
```

---

### Task 3: Find a lead by email

**Files:**
- Modify: `lib/leads/store.ts`
- Test: `lib/leads/store.test.ts`

**Interfaces:**
- Produces: `LeadStore.findLeadByEmail(email: string): Promise<{ id: string; mobile: string | null; declaredMonthlyPay: number | null } | null>`. Task 5 consumes it.

- [ ] **Step 1: Write the failing tests**

```ts
it("matches an address whose stored casing differs", async () => {
  // Only the cohort importer lower-cases. /api/leads and the lead-form path
  // merely trim, so stored casing is inconsistent by construction.
  await expect(store.findLeadByEmail("Dave@Example.com")).resolves.toMatchObject({ id: "lead-1" });
});

it("does not let a wildcard in the address widen the match", async () => {
  // An unescaped ilike pattern would make "%@example.com" match other people.
  await expect(store.findLeadByEmail("%@example.com")).resolves.toBeNull();
});

it("returns the most recent lead when an address has duplicates", async () => {
  // Live data already contains duplicates from the imported cohorts.
  await expect(store.findLeadByEmail("dupe@example.com")).resolves.toMatchObject({ id: "lead-newest" });
});
```

- [ ] **Step 2: Run them and verify they fail**

Run: `npx vitest run lib/leads/store.test.ts -t "findLeadByEmail"`
Expected: FAIL, the method does not exist.

- [ ] **Step 3: Implement**

Use `.ilike("email", escapeForIlike(email.trim()))`, the same pair `findAdoptableCases` uses, and import `escapeForIlike` rather than writing a second copy. Order by `created_at` descending and take one. A query error returns null, which routes the caller to the insert branch: creating a second lead on a transient read failure is recoverable, whereas refusing capture loses the subbie entirely.

**Do not add a unique constraint on `email` in this stage.** Live data already contains duplicates from the imported cohorts, so the index would fail to create. Deduplicating existing rows is its own piece of work.

**Deliberate deviation from the spec:** it asks for "a plain, non-unique index on `lower(email)` for lookup speed". Do not add one. An expression index on `lower(email)` is not used by an `ilike` query, so it would cost a migration and buy nothing; making it useful would mean switching the predicate to `lower(email) = lower($1)`, which diverges from `findAdoptableCases` and hands us two different definitions of "the same address". `leads` is in the hundreds of rows. Correctness and consistency win over a scan this size.

- [ ] **Step 4: Verify and commit**

Run: `npx vitest run lib/leads/store.test.ts` then `npx tsc --noEmit`

```bash
/usr/bin/git add lib/leads/store.ts lib/leads/store.test.ts
/usr/bin/git commit -m "feat(leads): look a lead up by email, case-insensitively"
```

---

### Task 4: Send the return link

**Files:**
- Create: `lib/leads/return-link.ts`, `lib/leads/return-link.test.ts`

**Interfaces:**
- Consumes: Task 2's accessors, Task 3's lookup.
- Produces: `sendReturnLink({ leadId, mobile, declaredMonthlyPay }): Promise<{ sent: boolean; maskedMobile: string | null }>`. Task 5 consumes it.

- [ ] **Step 1: Write the failing tests**

```ts
it("sends the estimate link when a declared figure exists", async () => {
  await sendReturnLink({ leadId: "lead-1", mobile: "+447700900123", declaredMonthlyPay: 3000 });
  expect(sendSmsMessage).toHaveBeenCalledWith("+447700900123", expect.stringContaining("/estimate/tok_live"));
});

it("sends the upload link when no figure is on file", async () => {
  await sendReturnLink({ leadId: "lead-1", mobile: "+447700900123", declaredMonthlyPay: null });
  expect(sendSmsMessage).toHaveBeenCalledWith("+447700900123", expect.stringContaining("/upload/tok_live"));
});

it("mints a fresh token on the SAME lead when none is live", async () => {
  findActiveTokenForLead.mockResolvedValue(null);
  await sendReturnLink({ leadId: "lead-1", mobile: "+447700900123", declaredMonthlyPay: null });
  expect(createUploadLink).toHaveBeenCalledWith("lead-1");
});

it("does not send twice inside the throttle window", async () => {
  lastReturnLinkSentAt.mockResolvedValue(new Date().toISOString());
  const result = await sendReturnLink({ leadId: "lead-1", mobile: "+447700900123", declaredMonthlyPay: null });
  expect(sendSmsMessage).not.toHaveBeenCalled();
  // Byte-identical to a real send: a distinguishable throttle response is an oracle.
  expect(result).toEqual({ sent: true, maskedMobile: "•••123" });
});

it("still sends an SMS to a lead who declined WhatsApp", async () => {
  // The WhatsApp consent guard is WhatsApp-only. A WhatsApp refusal must never
  // block an SMS.
  whatsAppOptInFor.mockResolvedValue({ decision: "refused" });
  await sendReturnLink({ leadId: "lead-1", mobile: "+447700900123", declaredMonthlyPay: null });
  expect(sendSmsMessage).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run them and verify they fail**

Run: `npx vitest run lib/leads/return-link.test.ts`
Expected: FAIL, the module does not exist.

- [ ] **Step 3: Implement**

Order of operations, and the order matters: read the throttle first and return the masked destination without sending if inside the window; then resolve the token via `findActiveTokenForLead` (this will be its **first production caller**); mint on the same lead via `createUploadLink` only when that returns null; build the link with `estimateLinkFor(token)` when a figure exists and `${base}/upload/${token}` when it does not, reusing the rule `lib/lead-form/intake.ts` already applies; send with `sendSmsMessage`; record the send only on success.

**SMS, not a WhatsApp template.** A returning subbie has not messaged us, so the 24-hour free-form window is closed and `sendWhatsAppTemplate` needs a Meta-approved `contentSid`. A rejected submission burns the template name for 30 days. Keep the send behind one function so an approved template can be added later without touching the caller.

**Never log the link or the token.** Both are credentials. `CreateLinkResult.token` says so, and `estimateLinkFor`'s header says the estimate link is one too because it opens a page stating what the subbie earns.

- [ ] **Step 4: Verify and commit**

Run: `npx vitest run lib/leads/return-link.test.ts` then `npx tsc --noEmit`

```bash
/usr/bin/git add lib/leads/return-link.ts lib/leads/return-link.test.ts
/usr/bin/git commit -m "feat(leads): send a returning subbie their journey link"
```

---

### Task 5: The returning branch on POST /api/leads

**Files:**
- Modify: `app/api/leads/route.ts`
- Test: `app/api/leads/route.test.ts`

**Interfaces:**
- Consumes: Tasks 3 and 4.
- Produces: the response `{ ok: true, returning: true, maskedMobile: string | null }` with no `id` and no `token`. Task 6 consumes it.

- [ ] **Step 1: Write the failing tests**

```ts
it("creates no second lead for an address already on file", async () => {
  findLeadByEmail.mockResolvedValue({ id: "lead-1", mobile: "+447700900123", declaredMonthlyPay: null });
  const res = await POST(leadRequest({ email: "dave@example.com" }));
  expect(save).not.toHaveBeenCalled();
  expect(provisionCapturedLead).not.toHaveBeenCalled();
  expect(await res.json()).toEqual({ ok: true, returning: true, maskedMobile: "•••123" });
});

it("still inserts and provisions for an address never seen before", async () => {
  findLeadByEmail.mockResolvedValue(null);
  const res = await POST(leadRequest({ email: "new@example.com" }));
  expect(save).toHaveBeenCalled();
  expect((await res.json()).token).toBe("tok_new");
});
```

- [ ] **Step 2: Run them and verify they fail**

Run: `npx vitest run app/api/leads/route.test.ts -t "already on file"`
Expected: FAIL, every submission inserts today.

- [ ] **Step 3: Implement**

The lookup goes after validation and before `save`. On a hit: do not insert, do not call `provisionCapturedLead` (it would mint a second token on a lead that already has one, which is half the bug this stage exists to fix), call `sendReturnLink`, respond 200.

**Keep the unknown-address path byte-identical to today**, including the 201 status and the `{ ok, id, account, token? }` shape. Task 6 depends on it being unchanged, and it is the overwhelmingly common case.

- [ ] **Step 4: Verify and commit**

Run: `npx vitest run app/api/leads` then `npx tsc --noEmit`

```bash
/usr/bin/git add app/api/leads
/usr/bin/git commit -m "feat(leads): recognise a returning address instead of duplicating it"
```

---

### Task 6: The capture screen's returning outcome

**Files:**
- Modify: `components/calculator/steps/CaptureStep.tsx`, `components/Calculator.tsx`
- Test: `components/calculator/steps/CaptureStep.test.tsx`, `components/Calculator.test.tsx`

**Interfaces:**
- Consumes: Task 5's response.
- Produces: the capture screen renders a distinct "we have sent your link" state.

- [ ] **Step 1: Write the failing test, which is the one that protects the ad spend**

```tsx
it("fires no conversion when the address was already on file", async () => {
  // No lead was created. Firing these would count one subbie as two
  // conversions, corrupting ad-bid optimisation and reported CPA.
  fetchMock.mockResolvedValue(json({ ok: true, returning: true, maskedMobile: "•••123" }));
  await submitCaptureForm();
  expect(track).not.toHaveBeenCalledWith("lead_captured", expect.anything(), expect.anything());
  expect(window.fbq).not.toHaveBeenCalled();
  expect(await screen.findByText(/we have sent your link/i)).toBeTruthy();
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `npx vitest run components/calculator/steps/CaptureStep.test.tsx -t "fires no conversion"`
Expected: FAIL. `CaptureStep` fires both on any `result.ok`, and the returning response is `ok: true`.

- [ ] **Step 3: Implement**

Branch on `returning` **before** the analytics block at roughly `CaptureStep.tsx:215-251`, not after it. Widen `CaptureOutcome` and `onCaptured`'s destructure, and add a render branch in `Calculator.tsx` alongside `CaptureAcknowledgement`.

Copy, watching the em dash rule: "You have already started. We have sent your link to the mobile ending 123." Use `maskedMobile` when present; fall back to "to the mobile we have on file" when null, which is what a lead with no mobile yields.

**The masked destination will not survive a reload**, because `resume.ts`'s allow-list deliberately excludes PII and a masked mobile is still personal data. A cold reload restores `captured` and lands on the existing generic acknowledgement, which is correct: it says nothing false, it just says less.

- [ ] **Step 4: Verify and commit**

Run: `npx vitest run components/calculator components/Calculator.test.tsx` then `npx tsc --noEmit`

```bash
/usr/bin/git add components/calculator components/Calculator.tsx
/usr/bin/git commit -m "feat(calculator): tell a returning subbie where their link went"
```

---

### Task 7: Documentation

**Files:**
- Modify: `CLAUDE.md`, `.claude/rules/lead-capture.md`, `docs/corrections-log.md`

- [ ] **Step 1: Correct the claims this stage falsifies**

`CLAUDE.md`'s Lead Capture section states web capture has no dedupe and that a second submission inserts. Both become false. `.claude/rules/lead-capture.md` carries the same claim in more detail. The route comment at `app/api/leads/route.ts` saying "Web capture has no dedupe, so every submission inserts" must go with them.

- [ ] **Step 2: Record what did NOT change**

Two things a future reader will assume wrongly. `createUploadLink` still mints a second token whenever it is called on a lead that already has one; this stage stops calling it on the returning path but does not change the helper. And older live tokens on leads that already have duplicates stay open, because `findActiveTokenForLead` reads only the most recent row.

- [ ] **Step 3: Run the full gauntlet**

```bash
npm test
npx tsc --noEmit
npm run lint
npm run check:no-em-dash
npm run build
```

- [ ] **Step 4: Commit and open the PR**

Title: `feat(leads): one lead per email, and send a returning subbie their link`

---

## Verification that the stage achieved its goal

- [ ] Capture with a new address: lands on `/upload/<token>` exactly as before.
- [ ] Capture again with the same address: no second `leads` row, no second `cis_documents` row, a message arrives on the mobile, and the screen names the masked destination.
- [ ] Follow the link from the message: it opens the SAME journey, with any documents already sent still shown.
- [ ] Submit the same address a third time inside ten minutes: no second message, and the screen says the same thing it said the first time.
- [ ] Capture with a figure, then follow the link: it opens `/estimate/<token>` showing that figure rather than an empty field.
- [ ] Confirm no `lead_captured` event and no Meta Pixel `Lead` event fires on any returning submission.
