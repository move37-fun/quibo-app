# P4 — The tokenised page becomes the destination: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After capture, send the subbie to `/upload/<token>` and let them upload **everything** there — CIS, bank and credit-card statements — with no identity questions, so the journey runs upload → parse → review → pay and UTR/NI is asked last.

**Architecture:** Four changes to existing surfaces, in dependency order: widen the token door to accept card statements, add a files-only CIS door for the token, rebuild the token page around uploads, then redirect after capture. The in-flow calculator steps stay as the fallback.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest, Biome, Supabase Storage.

**Spec:** [docs/superpowers/specs/2026-09-10-grouped-document-progress-design.md](../specs/2026-09-10-grouped-document-progress-design.md) — sub-project P4.

## Global Constraints

- **British English** in prose, comments, commits and PR text. Never respell an external identifier.
- **Never commit to `develop` or `main`.** Branch → PR → squash-merge.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before every commit.
- ⛔ **P1 MUST BE MERGED FIRST.** After this change every captured lead has a token in their address bar rather than only the lead-form path. Shipping this onto the open Meta leak multiplies it, during the campaign.
- ⛔ **THE REDIRECT MUST BE A DOCUMENT NAVIGATION**, never `router.push` or `<Link>`. `fbevents.js` has no uninstall API: a soft navigation carries a resident pixel into the token route and Meta's automatic collection transmits the URL — the credential — with no call from our code. `test/no-soft-nav-into-internal-routes.test.ts` (extended in P1) is the ratchet.
- ⚠️ **The token must not be spent by uploading.** Only the identity-bearing CIS submission stamps `submitted_at`. A files-only CIS upload stamps `statements_received_at` and leaves the link working.
- ⚠️ **Ownership switches are exhaustive on purpose.** A fourth kind added without its endpoint must be a compile error, not a misrouted upload.

## File Structure

| File | Responsibility |
| --- | --- |
| `components/bank-statements/StatementUploadForm.tsx` | Render the card zone on the token door too |
| `app/api/bank-statements/submit-by-token/route.ts` | Read and store `cardFiles` |
| `app/api/cis-documents/statements-by-token/route.ts` | **New** — files-only CIS, token-proved, does not spend the token |
| `app/upload/[token]/page.tsx` | Uploads first; identity form removed |
| `components/Calculator.tsx` | Redirect after capture, with the no-token fallback |

---

### Task 1: Card statements through the token door

**Files:**
- Modify: `components/bank-statements/StatementUploadForm.tsx:137`
- Modify: `app/api/bank-statements/submit-by-token/route.ts`
- Test: `components/bank-statements/StatementUploadForm.test.tsx`, `app/api/bank-statements/submit-by-token/route.test.ts`

**Interfaces:**
- Consumes: `StatementUploadOwnership` (existing union), the existing `cardFiles` multipart field name used by `/api/bank-statements/submit`.
- Produces: the token endpoint accepting `cardFiles`, same field name and same `sourceType: "credit_card"` tagging as the session door.

⚠️ **This task is why the whole sub-project is safe.** The card zone currently renders only for `ownership.kind === "session"`. Task 4 stops the journey using that door, so without this change credit-card statements would have **no door anywhere in the product**.

- [ ] **Step 1: Write the failing component test**

```tsx
it("offers the credit-card zone on the token door", () => {
  // Task 4 routes every captured subbie here, and this is the only surface that
  // accepts card statements. Without it, "upload all your documents" is false.
  render(<StatementUploadForm ownership={{ kind: "token", token: "tok_1" }} />);

  expect(screen.getByLabelText(/credit card/i)).toBeTruthy();
});

it("still withholds it from the signed-in dashboard door", () => {
  // Unchanged deliberately: the dashboard route does not read `cardFiles`.
  render(
    <StatementUploadForm ownership={{ kind: "dashboard", leadId: "lead-1" }} />,
  );

  expect(screen.queryByLabelText(/credit card/i)).toBeNull();
});
```

⚠️ Read the existing test file first and reuse its render helper and the real label text from `CardStatementZone`; the matcher above is illustrative.

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/bank-statements/StatementUploadForm.test.tsx`
Expected: FAIL — the token render finds no card zone.

- [ ] **Step 3: Widen the gate**

Replace line 137:

```ts
  // The card zone renders wherever the ENDPOINT can store card files. The
  // dashboard door still cannot, so this is not simply "not session".
  const showCardZone =
    ownership.kind === "session" || ownership.kind === "token";
```

Update the module doc's line about the zone being "gated to the SESSION ownership door" to name both doors and say why the dashboard is still excluded.

- [ ] **Step 4: Write the failing route test**

```ts
it("stores card files against the batch, tagged as credit_card", async () => {
  const form = new FormData();
  form.set("token", TOKEN);
  form.set("consent", "true");
  form.append("files", pdf("march.pdf"));
  form.append("cardFiles", pdf("card-march.pdf"));

  const res = await POST(request(form));

  expect(res.status).toBe(201);
  const stored = savedBatch();
  expect(stored.files).toHaveLength(2);
  expect(stored.files.find((f) => f.name === "card-march.pdf")?.sourceType).toBe(
    "credit_card",
  );
});

it("still accepts a card-only submission", async () => {
  // Rich, 2026-09-04: "also/instead". A card statement is accepted with no bank
  // statement beside it, so the emptiness check must span BOTH zones.
  const form = new FormData();
  form.set("token", TOKEN);
  form.set("consent", "true");
  form.append("cardFiles", pdf("card-march.pdf"));

  expect((await POST(request(form))).status).toBe(201);
});
```

- [ ] **Step 5: Run it and watch it fail**

Run: `npx vitest run app/api/bank-statements/submit-by-token/route.test.ts`
Expected: FAIL — one file stored, `sourceType` undefined; the card-only case 400s.

- [ ] **Step 6: Read cardFiles in the token route**

Mirror `/api/bank-statements/submit` exactly: read `form.getAll("cardFiles")`, apply the **same** per-zone cap and the same combined size and count checks, tag them `sourceType: "credit_card"`, and make the "attach at least one" check pass when **either** zone has files. Copy the ordering of checks (count → MIME → size → total) rather than inventing a new order.

- [ ] **Step 7: Run both suites and watch them pass**

Run: `npx vitest run components/bank-statements/StatementUploadForm.test.tsx app/api/bank-statements/submit-by-token/route.test.ts`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add components/bank-statements/StatementUploadForm.tsx app/api/bank-statements/submit-by-token/route.ts components/bank-statements/StatementUploadForm.test.tsx app/api/bank-statements/submit-by-token/route.test.ts
git commit -m "feat(upload): accept credit-card statements through the token door"
```

---

### Task 2: A files-only CIS door for the token

**Files:**
- Create: `app/api/cis-documents/statements-by-token/route.ts`
- Create: `app/api/cis-documents/statements-by-token/route.test.ts`

**Interfaces:**
- Consumes: `getCisDocumentStore().findLeadForUnexpiredToken(token)` — the same server-side resolution `/api/upload/parse-status` uses.
- Produces: `POST /api/cis-documents/statements-by-token`, accepting `token` + `consent` + `files`, stamping `statements_received_at`.

⚠️ **A DELIBERATE REVERSAL, and the plan should say so in the route's header.** `/api/cis-documents/statements` carries this comment:

> There is no by-token variant on purpose: the tokenised page already has its own CIS form.

That rationale is exactly what Task 3 retires — the token page stops having an identity-bearing CIS form. Record the reversal and its reason; do not delete the sentence as though it were an oversight.

- [ ] **Step 1: Write the failing test**

```ts
it("stamps statements_received_at and does NOT spend the token", async () => {
  // The whole point: the subbie can keep coming back to this link. Only the
  // identity-bearing submission spends it, and that has moved off this page.
  const res = await POST(request({ token: TOKEN, consent: "true", files: [pdf("cis-01.pdf")] }));

  expect(res.status).toBe(201);
  expect(stored.statementsReceivedAt).not.toBeNull();
  expect(stored.submittedAt).toBeNull();
  expect(tokenStillValid(TOKEN)).toBe(true);
});

it("resolves the lead server-side and ignores a body-supplied one", async () => {
  // The rule that keeps this from becoming a case-enumeration door.
  await POST(request({ token: TOKEN, leadId: "attacker-chosen", consent: "true", files: [pdf("cis-01.pdf")] }));

  expect(savedFor()).toBe(LEAD_FROM_TOKEN);
});

it("refuses an unknown token without revealing that it is unknown", async () => {
  const res = await POST(request({ token: "nope", consent: "true", files: [pdf("cis-01.pdf")] }));

  expect(res.status).toBe(404);
});

it("requires consent", async () => {
  const res = await POST(request({ token: TOKEN, files: [pdf("cis-01.pdf")] }));

  expect(res.status).toBe(400);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run app/api/cis-documents/statements-by-token/route.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the route**

Copy `/api/cis-documents/statements` and change **only** the ownership proof: resolve `leadId` from the token via `findLeadForUnexpiredToken` instead of reading `leadId` + `sessionId`. Keep its validation, its 24-file cap, its storage path shape and its `notifyOpsDocumentsReceived(leadId, "cis")` call unchanged.

Header must state: it stamps `statements_received_at`, never `submitted_at`; it does **not** claim the token; and it exists because the identity form left the token page.

- [ ] **Step 4: Run and watch it pass**

Run: `npx vitest run app/api/cis-documents/statements-by-token/route.test.ts`
Expected: PASS.

- [ ] **Step 5: Correct the sibling route's comment**

In `app/api/cis-documents/statements/route.ts`, replace the "no by-token variant on purpose" sentence with a pointer to the new route and the reason the original rationale expired.

- [ ] **Step 6: Commit**

```bash
git add app/api/cis-documents/statements-by-token app/api/cis-documents/statements/route.ts
git commit -m "feat(cis): add a files-only CIS door proved by the upload token"
```

---

### Task 3: Rebuild the token page around uploads

**Files:**
- Modify: `app/upload/[token]/page.tsx`
- Test: `app/upload/[token]/page.test.tsx`

**Interfaces:**
- Consumes: Task 1's card zone, Task 2's route.
- Produces: a page whose primary content is three drop zones and the progress list, with **no UTR/NI form**.

⚠️ **Identity is not being deleted, it is moving.** The dashboard path already asks it at `prepare_return`, after authorise — so this task removes a duplicate ask that sits at the worst possible moment, not a required one. ⛔ Do not also remove `CisUploadForm`: it is still the identity-bearing submission reached from the lead-form/WhatsApp journey. Check its other call sites before touching the component itself.

- [ ] **Step 1: Write the failing test**

```tsx
it("leads with the upload zones and asks for no identity", async () => {
  const page = await UploadPage({ params: { token: TOKEN } });
  render(page);

  expect(screen.getByLabelText(/cis statements/i)).toBeTruthy();
  expect(screen.getByLabelText(/bank statements/i)).toBeTruthy();
  expect(screen.getByLabelText(/credit card/i)).toBeTruthy();
  // The UTR ask has moved to prepare-return, where the dashboard path already
  // asks it, AFTER payment. Asking here converts worse and duplicates it.
  expect(screen.queryByLabelText(/utr/i)).toBeNull();
  expect(screen.queryByLabelText(/national insurance/i)).toBeNull();
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run "app/upload/[token]/page.test.tsx"`
Expected: FAIL — the UTR field is present.

- [ ] **Step 3: Swap the CIS form for the files-only zone**

Replace the `<CisUploadForm .../>` block with a files-only CIS zone posting to Task 2's route. Keep `<CaseProgress>` and `<ParseProgressList token={token} />` exactly where they are, and keep the already-submitted `MessagePanel` branches — a subbie who used the old identity flow must still get a sensible page.

- [ ] **Step 4: Run and watch it pass**

Run: `npx vitest run "app/upload/[token]/page.test.tsx"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add "app/upload/[token]" && git commit -m "feat(upload): lead the token page with uploads, not identity"
```

---

### Task 4: Redirect after capture

**Files:**
- Modify: `components/Calculator.tsx` (the `onCaptured` handler, ~line 622)
- Test: `components/Calculator.test.tsx`

**Interfaces:**
- Consumes: the `uploadToken` already returned by `CaptureStep`'s `onCaptured` payload and currently discarded.
- Produces: no new exports.

⛔ **`window.location.assign`, NOT `router.push`.** See the Global Constraints. This is the single line in this plan most likely to be "tidied" into a soft navigation by someone who does not know why.

- [ ] **Step 1: Write the failing test**

```tsx
it("sends a captured subbie to their tokenised page with a document navigation", async () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { assign } as unknown as Location);

  await captureWith({ leadId: "lead-1", uploadToken: "tok_abc", account: true });

  // A DOCUMENT navigation. router.push would keep the document alive and carry a
  // resident fbevents.js into a URL that IS the credential — the exact leak P1
  // closed. test/no-soft-nav-into-internal-routes.test.ts guards the <Link> form
  // of this mistake; this test guards the imperative one.
  expect(assign).toHaveBeenCalledWith("/upload/tok_abc");
});

it("falls back to the in-flow CIS step when capture returns no token", async () => {
  // provisionCapturedLead is best-effort and never throws, so a lead id with no
  // token is a real state. Redirecting to /upload/undefined would 404 a subbie
  // who has just handed over their details.
  const assign = vi.fn();
  vi.stubGlobal("location", { assign } as unknown as Location);

  await captureWith({ leadId: "lead-1", uploadToken: null, account: true });

  expect(assign).not.toHaveBeenCalled();
  expect(screen.getByText(/CIS statements/i)).toBeTruthy();
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/Calculator.test.tsx`
Expected: FAIL — nothing calls `location.assign`.

- [ ] **Step 3: Redirect**

In `onCaptured`, destructure the token and branch **before** `setStep("cis")`:

```tsx
onCaptured={({ leadId: id, account, uploadToken }) => {
  setCaptured(true);
  setLeadId(id || null);
  setAccountReady(account);

  // ⛔ A DOCUMENT NAVIGATION, NEVER router.push. fbevents.js has no uninstall
  // API, so a soft navigation carries a resident pixel into /upload/<token> —
  // a URL that IS the credential — and Meta's automatic collection transmits
  // it with no call from our code. See P1 and
  // test/no-soft-nav-into-internal-routes.test.ts.
  //
  // The token is used here and still never stored: it goes straight into the
  // navigation and never enters component state (finding 14's rule).
  if (id && uploadToken) {
    window.location.assign(`/upload/${uploadToken}`);
    return;
  }

  // FALLBACK. provisionCapturedLead is best-effort and never throws, so a
  // capture can return a lead id and no token. Those subbies keep the in-flow
  // path rather than landing on /upload/undefined.
  if (id) setStep("cis");
  else goToDone({ accountReady: account, leadId: id || null });
}}
```

⚠️ Confirm `CaptureStep`'s `onCaptured` payload actually carries the token under this name before writing the destructure; the comment in `Calculator.tsx` says it is returned but "deliberately NOT destructured".

- [ ] **Step 4: Run and watch it pass**

Run: `npx vitest run components/Calculator.test.tsx`
Expected: PASS, with every existing capture test still green.

- [ ] **Step 5: Commit**

```bash
git add components/Calculator.tsx components/Calculator.test.tsx
git commit -m "feat(calculator): send captured subbies to their tokenised page"
```

---

### Task 5: Ship it

- [ ] **Step 1: Full gauntlet**

```bash
npm run typecheck
npm run lint
npm run build
npx vitest run --reporter=json --outputFile=/tmp/p4-vitest.json
```

Read `numFailedTestSuites` from the JSON, not the printed count.

- [ ] **Step 2: Walk it on staging**

Capture a **fresh** alias → confirm the browser lands on `/upload/<token>` as a full page load (the network panel shows a document request, not a fetch) → upload CIS, bank and card statements → confirm one batch with card files tagged `credit_card`, `statements_received_at` stamped, `submitted_at` still NULL, and the link still working on reload.

- [ ] **Step 3: Confirm P1 still holds**

With analytics accepted, confirm **no pixel request** fires on the token page after the redirect. ⚠️ This is the check that catches a soft navigation slipping in: if `fbevents.js` is resident, P1 is defeated and the token is going to Meta again.

- [ ] **Step 4: Open the PR**

Title: `feat(upload): make the tokenised page the destination after capture`

Body must state: the card zone moved because the journey stops using the door that had it; the by-token CIS route is a recorded reversal of a documented decision; identity moved to prepare-return where the dashboard path already asks it; and the redirect is a document navigation **on purpose**.

---

## Self-Review

**Spec coverage.** P4's four listed changes each have a task: redirect with the no-token fallback (Task 4), card zone on the token door (Task 1), by-token files-only CIS door (Task 2), identity form moved off the page (Task 3). The spec's P4 test list — redirect, fallback, card zone stored, CIS stamping the right column without spending the token — is covered by Tasks 1, 2 and 4. The "must not become a second sign-in door" constraint is honoured by Task 3 keeping the page's existing panels and adding no auth affordance.

**Placeholders.** None. Tasks 1 and 3 tell the implementer to read the existing test harness and the real label text rather than trusting illustrative matchers, and Task 4 tells them to confirm the payload field name — those are instructions with a stated reason, not gaps.

**Type consistency.** `ownership.kind` values (`session` / `token` / `dashboard`) match the existing union used in Task 1 and referenced in Task 3. The multipart field name `cardFiles` is the same in Task 1's component, its route and the session route it mirrors. `uploadToken` in Task 4 is flagged for confirmation against `CaptureStep` rather than assumed.

**Not in this plan.** The OTP before authorise is **deferred past the campaign** (Gabriel, 10 Sep) and belongs to P5's plan, where it must appear as a real, explicitly-deferred task rather than be dropped.
