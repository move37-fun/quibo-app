# P5 — The review surface: fix what hides the questions, then put them on the token

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the questions a subbie must answer look like questions they must answer, give the page an ending, and then make the whole surface reachable with the upload token instead of an email round-trip.

**Architecture:** Tasks 1–3 fix the signed-in page that exists today and depend on nothing — they are the largest conversion win in this programme and should ship first. Tasks 4–5 add a token ownership proof beside the session one, following the road `bank_statement_uploads` already built. Task 6 is the deferred payment check, kept as a real task.

**Tech Stack:** Next.js 16 App Router, React 19, shadcn `base-nova` on Base UI (**`render` prop, never Radix `asChild`**), Tailwind v4 CSS-first, Vitest.

**Spec:** [docs/superpowers/specs/2026-09-10-grouped-document-progress-design.md](../specs/2026-09-10-grouped-document-progress-design.md) — sub-project P5.

## Global Constraints

- **British English** in prose, comments, commits and PR text. Never respell an external identifier.
- **Never commit to `develop` or `main`.** Branch → PR → squash-merge.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before every commit.
- ⛔ **`FORM_COPY` is REGULATED COPY.** "Confirm answers" confirms the *form*; it does not file anything. Do not solve a UX problem by relabelling it.
- ⛔ **Presentation category is not claim category.** The nine `ExpenseCategoryId` values decide allowability behind `EXPENSE_TAXONOMY_SIGNED_OFF`; `PresentationCategory` decides a card's title and question shape only.
- ⛔ **Categorisation emits `Proposal` and never a claim.** Only this surface produces `Confirmed`. No copy here may imply anything is agreed before the subbie answers.
- ⚠️ Tasks 4–5 need **P1 merged** (the token reaches the address bar) and are most useful after **P4**.

---

## ✅ DECIDED — everything is answerable with the token

**Gabriel, 10 Sep 2026: *"I want everything doable with the token."*** So the token surface asks
**every** question, vehicles and motor method included. That rules out option 1 below, and the way
it is delivered is **option 4**, added after the decision: per-person artefacts are written against
the **lead**, and **promoted to the profile** the first time a verified session adopts the case.

⛔ **It is NOT delivered by resolving a profile from the lead's email (option 3).** That is the one
route to this goal that can silently corrupt a third party, and the goal does not require it — see
the analysis below, which is kept because a future reader will otherwise reach for option 3 as the
obvious shortcut.

**Why the lead, then promote:**

- **Nothing a token-holder does can ever touch a stranger's profile.** A lead-scoped row is
  reachable only through the token minted for that lead.
- **Per-person semantics resume the moment identity is verified.** Adoption already matches on a
  magic-link-verified address, so promotion happens exactly when we are entitled to say who the
  person is — not before.
- **It needs no new trust rule**, only a nullable column and a promotion step.

⚠️ **The bounded cost, stated so nobody discovers it in a year.** A method lock exists to keep a
vehicle's method consistent **across tax years**. A customer who pays by token and **never signs
in** leaves the lock lead-scoped, so returning next year under a new lead finds no lock and could
choose a different method — the inconsistency the lock exists to prevent. It cannot bite before
the next tax year, and the fix when it matters is to key the lookup on the UTR collected at
prepare-return. **Do not build that now; record it.**

⚠️ **Promotion must never overwrite.** If the adopting profile already holds a lock for that
vehicle, the profile's own lock **wins** and the lead-scoped one is discarded — a lock is permanent
evidence, and the verified one is the older and better-attested claim. Promotion is idempotent and
must be safe to run on every adoption.

---

### The analysis this decision came from — kept deliberately

**Per-person artefacts cannot be written from a token surface without a decision.**

`vehicles.profile_id` and `expense_method_locks.profile_id` are both keyed on the **profile**, not the lead — deliberately, because HMRC's method rule follows the vehicle across tax years, and a method lock is **permanent evidence**. The signed-in page gets `profile.id` from `requireCustomerSession()`. **A token surface has no session and therefore no verified profile.**

Resolving a profile from the lead's email would invert the safety property the codebase is built around. `findAdoptableCases` matches on a **magic-link-verified** address precisely because *"one mistyped address at the calculator, a real address belonging to someone else, and that person is shown a stranger's name, phone, figures and bank statements."* Going the other way is worse in a quieter way: a subbie who mistypes their email at capture would have their **vehicle roster and a permanent method lock written onto a stranger's profile**, and that stranger would see them on their next legitimate sign-in.

**Three options, none free:**

1. **Token surface asks per-CASE questions only.** The merchant apportionment cards need no profile. Vehicle roster and motor method stay behind the sign-in that already happens before payment. **Smallest and safest; recommended for the campaign.** Cost: motor questions — often the largest deduction — are not answered on the token path.
2. **Key per-person artefacts on `leadId` for the token path.** Safe against contamination, but breaks the per-person semantics the lock depends on and creates a merge problem the first time that subbie signs in.
3. **Resolve the profile by the lead's email.** Simplest to write, and the one option that can silently corrupt a third party's tax evidence. ⛔ **REJECTED.**
4. **Write against the lead; promote to the profile on first verified adoption.** ✅ **CHOSEN** — delivers "everything doable with the token" with no contamination path. Costs one migration, one promotion step, and the cross-year caveat above.

⚠️ **Why option 3 is rejected even though it reaches the same goal.** `createCustomerAccount`
reports success for an account that **already existed**, so a mistyped address at capture silently
associates the lead with a stranger's existing profile. Writing per-person rows from a token then
puts that subbie's vehicles and a **permanent** method lock on the stranger's record, visible to
them at their next legitimate sign-in. Option 4 reaches the identical user-visible outcome and
cannot do this.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `lib/expense-form/copy.ts` | Split the held copy into "yours to answer" and "ours to check" |
| `components/dashboard/ExpenseFormPage.tsx` | Two buckets, real affordances, open-by-default for answerable cards |
| `app/dashboard/questions/page.tsx` | Name the case; give the primary action something true to say |
| `app/api/dashboard/answers/route.ts` | Accept a token ownership proof beside the session |
| `supabase/migrations/…_lead_scoped_vehicles_and_locks.sql` | **New** — let vehicles and locks belong to a lead |
| `lib/live-questions/store.ts` | An owner discriminant: profile or lead |
| `lib/live-questions/promote.ts` | **New** — move lead-scoped rows to the profile on adoption |
| `app/upload/[token]/questions/page.tsx` | **New** — the token-scoped review surface, asking everything |

---

### Task 1: Stop hiding the questions

**Files:**
- Modify: `lib/expense-form/copy.ts`
- Modify: `components/dashboard/ExpenseFormPage.tsx:59-63,190-240`
- Test: `components/dashboard/ExpenseFormPage.test.tsx`

**Interfaces:**
- Consumes: `CardStatus` (`needs_answer | needs_review | ready_for_draft | excluded`), `ExpenseForm.heldTotalPence`.
- Produces: no new exports. `HELD_STATUSES` is replaced by two sets used only inside this file.

⚠️ **This is the highest-impact task in the whole programme.** Observed live, 10 Sep 2026: a case with 19 proposals rendered **11 cards** under *"Still being checked"* — *"We've found these but can't include them yet"* — with a **£0.00** total and one optional card open. Every question the subbie had to answer was behind copy telling them we were handling it, on rows with no hover, no cursor, no focus ring and no chevron. Gabriel: *"I didn't even know they could be clicked!"* He concluded the parse had failed. It had completed perfectly.

⛔ **Do NOT solve this by merging `needs_answer` into another status.** `needs_review` genuinely is ours, and `heldTotalPence` sums over both by Rich's §6 design. The bug is that one word covers a customer obligation and an internal hold.

- [ ] **Step 1: Write the failing test**

```tsx
it("puts cards awaiting the customer under their own heading, not 'Still being checked'", () => {
  const form = formWith([
    card({ id: "vehicle", title: "Vehicle costs", status: "needs_answer" }),
    card({ id: "tools", title: "Tools & materials", status: "needs_answer" }),
    card({ id: "held", title: "Overnight stay", status: "needs_review" }),
  ]);

  render(<ExpenseFormPage leadId="lead-1" form={form} />);

  // "Still being checked" describes OUR processing. A needs_answer card is
  // waiting on THEM, and filing it under that heading is what produced a
  // £0.00 total and a tester who thought parsing had failed.
  const yours = screen.getByRole("heading", { name: /2 things to check/i });
  expect(yours).toBeTruthy();
  expect(screen.getByRole("heading", { name: /still being checked/i })).toBeTruthy();
});

it("renders an answerable card open, not collapsed behind a click nobody sees", () => {
  const form = formWith([
    card({ id: "vehicle", title: "Vehicle costs", status: "needs_answer" }),
  ]);

  render(<ExpenseFormPage leadId="lead-1" form={form} />);

  // The fields must be reachable without discovering that a row is a button.
  expect(screen.getByLabelText(/private use/i)).toBeTruthy();
});

it("still sums both statuses into the held total", () => {
  // Rich's §6: heldTotalPence spans needs_answer AND needs_review. Splitting
  // the PRESENTATION must not split the figure.
  const form = formWith(
    [
      card({ id: "a", status: "needs_answer" }),
      card({ id: "b", status: "needs_review" }),
    ],
    { heldTotalPence: 12_345 },
  );

  render(<ExpenseFormPage leadId="lead-1" form={form} />);

  expect(screen.getByText(/£123\.45/)).toBeTruthy();
});
```

⚠️ Reuse the existing test file's `card`/`formWith` helpers and the real field label from a vehicle card; the matchers above are illustrative.

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/dashboard/ExpenseFormPage.test.tsx`
Expected: FAIL — no "things to check" heading; the vehicle field is not in the DOM because the card is collapsed.

- [ ] **Step 3: Add the copy**

In `lib/expense-form/copy.ts`, beside `heldHeading` / `heldHelp`:

```ts
  /**
   * ⚠️ TWO BUCKETS, TWO OWNERS. `needs_answer` is waiting on the CUSTOMER and
   * `needs_review` on US, and calling both "Still being checked" told every
   * subbie to sit and wait for work that was waiting for them — a £0.00 total
   * with eleven unanswered questions hidden underneath it (10 Sep 2026).
   * The count is part of the copy: "some things" does not move anyone.
   */
  yoursHeading: (n: number) =>
    n === 1 ? "1 thing to check" : `${n} things to check`,
  yoursHelp:
    "Quick questions about what we found. Answering them is what puts these costs in your total.",
```

- [ ] **Step 4: Split the bucket and give the rows affordances**

Replace `HELD_STATUSES` with two sets:

```ts
/** Waiting on the CUSTOMER. Rendered open, under its own heading. */
const AWAITING_CUSTOMER: ReadonlySet<CardStatus> = new Set(["needs_answer"]);
/** Waiting on US. Rich's §6 "held" bucket keeps this name and this copy. */
const AWAITING_US: ReadonlySet<CardStatus> = new Set(["needs_review"]);
```

Render the `AWAITING_CUSTOMER` cards **like the open cards** — a plain `ExpenseCardView` list, no `Collapsible` — under `FORM_COPY.yoursHeading(n)`. Leave the `AWAITING_US` section exactly as it is today, including `heldTotalPence`, which still sums **both** sets.

For any collapsible that remains, give the trigger real affordances:

```tsx
<CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between gap-4 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
  <span>{card.title}</span>
  <span className="flex items-center gap-2">
    <span className="shrink-0 text-muted-foreground tabular-nums">…</span>
    <ChevronDown
      aria-hidden
      className="size-4 shrink-0 transition-transform group-data-[closed]/collapsible:-rotate-90"
    />
  </span>
</CollapsibleTrigger>
```

⚠️ **Check the real attribute** in `components/ui/collapsible.tsx` before using `data-closed` — the observed DOM carries `data-closed=""` when shut, but confirm rather than trust this snippet.

- [ ] **Step 5: Run and watch it pass**

Run: `npx vitest run components/dashboard/ExpenseFormPage.test.tsx`
Expected: PASS, with every existing case still green.

- [ ] **Step 6: Commit**

```bash
git add lib/expense-form/copy.ts components/dashboard/ExpenseFormPage.tsx components/dashboard/ExpenseFormPage.test.tsx
git commit -m "fix(questions): stop filing the subbie's own questions under 'still being checked'"
```

---

### Task 2: Give the primary action something true to say

**Files:**
- Modify: `components/dashboard/ExpenseFormPage.tsx:264-272`
- Test: `components/dashboard/ExpenseFormPage.test.tsx`

⚠️ **The current behaviour is narrower than it looks, so fix the right thing.** `onClick={() => router.refresh()}` is correct: the page's *all-answered* branch owns the authorise control, so re-reading server state is exactly how a completed form moves on. The defect is that with work outstanding, pressing it re-fetches, finds the same state, and says **nothing** — indistinguishable from a broken button. ⛔ Do not relabel `FORM_COPY.confirm` and do not make this button file anything.

- [ ] **Step 1: Write the failing test**

```tsx
it("says what is still outstanding instead of silently re-fetching", async () => {
  const form = formWith([card({ id: "a", status: "needs_answer" })]);
  render(<ExpenseFormPage leadId="lead-1" form={form} />);

  fireEvent.click(screen.getByRole("button", { name: /confirm answers/i }));

  expect(await screen.findByRole("status")).toHaveTextContent(/1 (thing|question)/i);
});

it("says nothing of the sort when everything is answered", () => {
  const form = formWith([card({ id: "a", status: "ready_for_draft" })]);
  render(<ExpenseFormPage leadId="lead-1" form={form} />);

  fireEvent.click(screen.getByRole("button", { name: /confirm answers/i }));

  // The all-answered branch above owns what happens next; this component must
  // not grow a second opinion about it.
  expect(screen.queryByRole("status")).toBeNull();
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/dashboard/ExpenseFormPage.test.tsx`
Expected: FAIL — no status message is ever rendered.

- [ ] **Step 3: Implement**

Count the `AWAITING_CUSTOMER` cards from Task 1. On click: always `router.refresh()` (unchanged), and when that count is above zero, set a `role="status"` line naming it and pointing at the section. Add no navigation.

- [ ] **Step 4: Run and watch it pass**

Run: `npx vitest run components/dashboard/ExpenseFormPage.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add components/dashboard/ExpenseFormPage.tsx components/dashboard/ExpenseFormPage.test.tsx
git commit -m "fix(questions): tell the subbie what is outstanding when they confirm"
```

---

### Task 3: Name the case on screen

**Files:**
- Modify: `app/dashboard/questions/page.tsx:529-531`
- Test: `app/dashboard/questions/page.test.tsx`

⚠️ Found live: four test leads under four aliases delivering to one inbox meant an older sign-in link opened an **empty** case, and the resulting screen was indistinguishable from a parsing failure. A real subbie with one address will rarely hit this — but the page naming the documents it was built from turns a confusing hour into a glance.

- [ ] **Step 1: Write the failing test**

```tsx
it("names the documents these questions came from", async () => {
  render(await QuestionsPage({ searchParams: Promise.resolve({ case: LEAD }) }));

  expect(screen.getByText(/24 statements/i)).toBeTruthy();
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run app/dashboard/questions/page.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

Under the existing `<h1>`, render one line from data the page already holds — the batch's file count and upload date. ⛔ **No money and no PII**: a count and a date only.

- [ ] **Step 4: Run and watch it pass, then commit**

```bash
git add app/dashboard/questions/page.tsx app/dashboard/questions/page.test.tsx
git commit -m "feat(questions): say which documents these questions came from"
```

---

### Task 4: A token ownership proof on the answers route

**Files:**
- Modify: `app/api/dashboard/answers/route.ts:592-660`
- Test: `app/api/dashboard/answers/route.test.ts`

**Interfaces:**
- Consumes: `getCisDocumentStore().findLeadForUnexpiredToken`.
- Produces: the route accepting `{ ownership: {kind:"session"} | {kind:"token", token} }`.

⛔ **THE RULE THIS ROUTE EXISTS TO ENFORCE MUST SURVIVE:** *"`leadId` in the body is a claim, never a credential."* In the session branch it is re-checked against `findAdoptableCases(profile.email)`. In the token branch the lead is **resolved from the token server-side** and the body's `leadId` is **ignored entirely**. Follow the exhaustive-switch shape `bank_statement_uploads` already uses, so a fourth ownership kind is a compile error.

- [ ] **Step 1: Write the failing test**

```ts
it("accepts an answer proved by the upload token", async () => {
  const res = await post({ ownership: { kind: "token", token: TOKEN }, answer: apportionment() });

  expect(res.status).toBe(200);
  expect(savedFor()).toBe(LEAD_FROM_TOKEN);
});

it("ignores a body-supplied leadId in the token branch", async () => {
  await post({
    ownership: { kind: "token", token: TOKEN },
    leadId: "attacker-chosen",
    answer: apportionment(),
  });

  expect(savedFor()).toBe(LEAD_FROM_TOKEN);
});

it("still refuses a session request with no session", async () => {
  noSession();
  const res = await post({ ownership: { kind: "session" }, leadId: LEAD, answer: apportionment() });

  expect(res.status).toBe(401);
});

it("refuses an unknown token the same way it refuses an unowned case", async () => {
  const res = await post({ ownership: { kind: "token", token: "nope" }, answer: apportionment() });

  expect(res.status).toBe(404);
});
```

- [ ] **Step 2: Run it and watch it fail, then implement, then re-run**

Run: `npx vitest run app/api/dashboard/answers/route.test.ts`
Keep both flag checks (`CUSTOMER_DASHBOARD_ENABLED`, `EXPENSE_TAXONOMY_SIGNED_OFF`) **before** either ownership branch, exactly as they are today.

- [ ] **Step 3: Commit**

```bash
git add app/api/dashboard/answers app/api/dashboard/answers/route.test.ts
git commit -m "feat(questions): accept the upload token as an ownership proof"
```

---

### Task 4b: Let per-person artefacts belong to a lead

**Files:**
- Create: `supabase/migrations/20260911090000_lead_scoped_vehicles_and_locks.sql`
- Modify: `lib/live-questions/store.ts` (reads and writes for vehicles and locks)
- Test: `lib/live-questions/store.test.ts`

**Interfaces:**
- Produces: an owner discriminant on both stores — `{kind:"profile", profileId}` | `{kind:"lead", leadId}` — used by Task 5 and by the promotion in Task 4c.

⚠️ **Both `profile_id` columns are `NOT NULL` today** (verified against quibo-test, 10 Sep 2026), so this migration is unavoidable for the chosen option.

- [ ] **Step 1: Write the migration**

```sql
-- Per-person artefacts may now belong to a LEAD until a verified session claims
-- the case. A token proves ownership of the LEAD, never the identity of the
-- PERSON, so writing profile-scoped rows from a token could put one subbie's
-- vehicles — and a PERMANENT method lock — on a stranger's profile whenever an
-- email was mistyped at capture. See the decision at the top of
-- docs/superpowers/plans/2026-09-10-p5-token-review-and-question-surface.md.
alter table public.vehicles
  alter column profile_id drop not null,
  add column if not exists lead_id uuid references public.leads(id) on delete cascade;

alter table public.expense_method_locks
  alter column profile_id drop not null,
  add column if not exists lead_id uuid references public.leads(id) on delete cascade;

-- Exactly one owner, always. A row with neither is unreachable; a row with both
-- would be promoted twice and could contradict itself.
alter table public.vehicles
  add constraint vehicles_one_owner
  check ((profile_id is null) <> (lead_id is null));

alter table public.expense_method_locks
  add constraint expense_method_locks_one_owner
  check ((profile_id is null) <> (lead_id is null));
```

⚠️ **Do NOT apply this to quibo-test from the branch.** Applying a migration to the shared test project before merge is what makes the develop deploy fail at "Apply database migrations".

- [ ] **Step 2: Write the failing store test**

```ts
it("reads and writes vehicles owned by a lead", async () => {
  await store.saveVehicle({ kind: "lead", leadId: LEAD }, { label: "Transit", kind: "van" });

  const mine = await store.vehiclesFor({ kind: "lead", leadId: LEAD });
  expect(mine).toHaveLength(1);
  // And it must be invisible to a profile that has not adopted the case.
  expect(await store.vehiclesFor({ kind: "profile", profileId: OTHER })).toEqual([]);
});
```

- [ ] **Step 3: Run it, watch it fail, thread the discriminant through, re-run**

Run: `npx vitest run lib/live-questions/store.test.ts`
Make the owner an **exhaustive switch**, so a third owner kind is a compile error rather than a silently unscoped query.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations lib/live-questions/store.ts lib/live-questions/store.test.ts
git commit -m "feat(questions): let vehicles and method locks belong to a lead"
```

---

### Task 4c: Promote on first verified adoption

**Files:**
- Create: `lib/live-questions/promote.ts`
- Test: `lib/live-questions/promote.test.ts`
- Modify: the adoption call site that runs when a verified session claims a case

- [ ] **Step 1: Write the failing test**

```ts
it("moves lead-scoped vehicles and locks onto the adopting profile", async () => {
  await promoteLeadArtefacts(LEAD, PROFILE);

  expect(await store.vehiclesFor({ kind: "profile", profileId: PROFILE })).toHaveLength(1);
  expect(await store.vehiclesFor({ kind: "lead", leadId: LEAD })).toEqual([]);
});

it("NEVER overwrites a lock the profile already holds", async () => {
  // A lock is PERMANENT EVIDENCE and the profile's own is the older, verified
  // claim. Promotion discards the lead-scoped one rather than replacing it.
  await givenProfileLock(PROFILE, VEHICLE, "mileage");
  await givenLeadLock(LEAD, VEHICLE, "actual_cost");

  await promoteLeadArtefacts(LEAD, PROFILE);

  expect(await lockFor(PROFILE, VEHICLE)).toBe("mileage");
});

it("is idempotent", async () => {
  await promoteLeadArtefacts(LEAD, PROFILE);
  await promoteLeadArtefacts(LEAD, PROFILE);

  expect(await store.vehiclesFor({ kind: "profile", profileId: PROFILE })).toHaveLength(1);
});
```

- [ ] **Step 2: Run it, watch it fail, implement, re-run, commit**

Run: `npx vitest run lib/live-questions/promote.test.ts`

```bash
git add lib/live-questions/promote.ts lib/live-questions/promote.test.ts
git commit -m "feat(questions): promote lead-scoped artefacts when a session adopts the case"
```

---

### Task 5: The token-scoped review page — every question

**Files:**
- Create: `app/upload/[token]/questions/page.tsx`
- Create: `app/upload/[token]/questions/page.test.tsx`

⛔ **This page asks EVERYTHING** — apportionment cards, vehicle roster, motor method, turnover — per Gabriel's decision. Per-person artefacts are written with `{kind:"lead", leadId}` from Task 4b, never against a profile.

⚠️ **Which flag gates it.** It must **not** ride `CUSTOMER_DASHBOARD_ENABLED` — that is the dashboard's flag and this is not the dashboard. Use `EXPENSE_TAXONOMY_SIGNED_OFF` alone, the gate that actually protects the regulated claim.

- [ ] **Step 1: Write the failing test**

```tsx
it("renders the apportionment cards for the token holder", async () => {
  render(await TokenQuestionsPage({ params: Promise.resolve({ token: TOKEN }) }));

  expect(screen.getByRole("heading", { name: /things to check/i })).toBeTruthy();
});

it("asks the vehicle questions too, scoped to the lead", async () => {
  // "Everything doable with the token" — including the largest deduction this
  // product produces. Safe because the answer is written against the LEAD.
  render(await TokenQuestionsPage({ params: Promise.resolve({ token: TOKEN }) }));

  expect(screen.getByText(/which vehicles/i)).toBeTruthy();
});

it("writes a vehicle against the lead and never a profile", async () => {
  await answerRoster(TOKEN, [{ label: "Transit", kind: "van" }]);

  expect(savedOwner()).toEqual({ kind: "lead", leadId: LEAD_FROM_TOKEN });
});

it("404s for an unknown token", async () => {
  await expect(
    TokenQuestionsPage({ params: Promise.resolve({ token: "nope" }) }),
  ).rejects.toThrow();
});
```

- [ ] **Step 2: Run it and watch it fail, then implement, then re-run**

Run: `npx vitest run "app/upload/[token]/questions/page.test.tsx"`
Reuse `buildExpenseForm`, `ExpenseFormPage` and `LiveQuestionsFlow` unchanged — the four statuses, the two totals and the deliberate absence of a combined total all stay as they are. The only difference from the signed-in page is the **owner** passed to the stores.

- [ ] **Step 3: Point the parse list at it**

Once `categorised === "done"`, `ParseProgressList` gains a link to `./questions`. **This is the answer to "nothing happened"** — it is the first time that screen has had an ending.

- [ ] **Step 4: Commit**

```bash
git add "app/upload/[token]/questions" components/upload/ParseProgressList.tsx
git commit -m "feat(upload): review the AI's findings without signing in"
```

---

### Task 6: ⏸️ DEFERRED — the one-time code before payment

**Status: deliberately not built.** Gabriel, 10 Sep 2026: *"Let's not bother too much with the message code for now. We will launch the campaign and see what happens. Probably very few users will pay."*

**So the campaign ships token-only payment**, an owned risk acceptance recorded in the spec with its date and owner.

⚠️ **The trigger for building it is VOLUME, not a date.** "Very few users will pay" is the entire basis of the acceptance, so it stops holding the moment payments become routine. **Revisit when `payments` carries its first handful of real rows.**

⚠️ **What is accepted until then:** anyone holding a forwarded `/upload/<token>` link can reach payment and, after it, a PDF carrying UTR, NI number, DOB, address and bank details.

**The design is agreed and ready** — see the spec's P5 section: `sendSmsMessage` (already built), SMS **not** WhatsApp (a STOP would otherwise block payment forever), the code stored hashed with an expiry and an attempt ceiling, a per-lead send throttle, and ⛔ **it must mint no Supabase session**.

- [ ] **Step 1: Do not build this yet. Check the trigger instead.**

```sql
select count(*) from payments where created_at > '2026-09-14';
```

If that is more than a handful, stop and raise it before shipping anything else on this surface.

---

## Self-Review

**Spec coverage.** P5's items each have a task: the ownership discriminant with the lead resolved server-side (Task 4), the token surface rendering `ExpenseFormPage` unchanged (Task 5), the ending for the parse list (Task 5 Step 3), the held-bucket copy and affordance defect (Task 1), "Confirm answers" (Task 2), naming the case (Task 3), and the deferred OTP (Task 6). The flag question the spec left open is answered in Task 5 (`EXPENSE_TAXONOMY_SIGNED_OFF`, not `CUSTOMER_DASHBOARD_ENABLED`).

**Gap found, raised, and decided.** The spec did not notice that `vehicles` and `expense_method_locks` are keyed on `profile_id`, which a token surface cannot supply. Raised as a blocking decision; Gabriel chose *"everything doable with the token"*, delivered by **option 4** — lead-scoped rows promoted on first verified adoption (Tasks 4b and 4c). ⛔ The obvious shortcut, resolving a profile from the lead's email, is **rejected and the reasoning kept**, because it is what a future reader will reach for.

**One consequence recorded rather than solved:** a customer who pays by token and never signs in leaves their method lock lead-scoped, so a return visit next tax year under a new lead finds no lock. It cannot bite before the next tax year and the fix, when it matters, is to key the lookup on the UTR collected at prepare-return.

**Placeholders.** None. Where a matcher or a data attribute is illustrative, the step says so and names the file to check.

**Type consistency.** `CardStatus` values are used identically in Tasks 1 and 2. `AWAITING_CUSTOMER` / `AWAITING_US` replace `HELD_STATUSES` in one file and are referenced by those names in Task 2. The ownership union in Task 4 matches the `{kind}` shape Task 5 relies on.
