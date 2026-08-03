# Anthropic DPA + Named Sub-processors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record the Anthropic DPA as evidence, replace the privacy page's role-based sharing list with a named two-section sub-processor disclosure rendered from one config module, and add a CI gate so an Anthropic transport cannot enter the tree without the disclosure being updated.

**Architecture:** `config/subprocessors.ts` is the single source of truth — a typed list where each entry carries a `status` of `active` or `planned` and a `jurisdiction` that decides whether a transfer safeguard is required. `app/privacy/page.tsx` renders from that list, so the page and the gate read the same data and cannot drift. Two test files split by responsibility: `config/subprocessors.test.ts` for data invariants (pure, colocated per repo convention) and `test/subprocessors-gate.test.ts` for repo-structure invariants (reads files, mirroring `test/migrations.test.ts`).

**Tech Stack:** TypeScript (strict), Next 16 App Router server components, Vitest, Biome.

## Global Constraints

- **Do not wire the transport.** No `@anthropic-ai/sdk` dependency, no route, no flag flip. `lib/statement-parse/` stays a pure library that transmits nothing. Adding the SDK is what the Task 3 gate is designed to *catch*.
- **Never invent a legal or factual value.** Entity names, processing locations and retention periods come from a live source (Task 1), not from recall. If a value cannot be confirmed, the task stops and reports it rather than writing a plausible one.
- **Do not add a retention period** to `app/privacy/page.tsx` line 181. That `TODO` stays; the period is Aaron's call.
- **English everywhere**, Conventional Commits, comment on changed code per `~/.claude/rules/comment-on-changes.md`.
- **Never commit to `develop`/`main`.** Work stays on `docs/anthropic-dpa-subprocessors`; a PreToolUse hook enforces this.
- **`npm test`, `npm run typecheck`, `npm run lint` must be green before every commit.** `npm run lint` output is mangled by the RTK filter — read it via `rtk proxy npm run lint`.
- **`npm run build` needs `npm ci` in this worktree first** (Turbopack won't resolve from the parent checkout). Only needed for tasks touching `app/`.
- Two `config/` values already model this gate pattern — read `config/bank-feed.ts` before writing Task 2 and match its comment density and its "callers pass state in, the module stays pure" style.

## File Structure

| File | Responsibility |
| --- | --- |
| `docs/anthropic-dpa.md` (create) | Evidence record: what was accepted, the transfer route, retention, the recurring sub-processor check. No code depends on it. |
| `config/subprocessors.ts` (create) | The typed list + the pure predicates over it. Single source of truth. |
| `config/subprocessors.test.ts` (create) | Data invariants: shape, non-emptiness, jurisdiction ⟺ mechanism. |
| `test/subprocessors-gate.test.ts` (create) | Repo-structure invariant: transport in the tree ⇒ Anthropic is `active`; the privacy page renders from the config. |
| `app/privacy/page.tsx` (modify) | Renders the two sections; gains the international-transfers section; `LAST_UPDATED` frozen. |
| `app/page.tsx` (modify, 1 line) | Minimal tense fix on the one claim that contradicts the disclosure. |
| `CLAUDE.md` (modify) | Two corrections entries. |
| `.claude/rules/document-intake.md` (modify) | Repoint the ⛔ gate at the new evidence doc + gate test. |

---

### Task 1: The evidence record, and the facts it depends on

This task is first because Tasks 2 and 3 write entity names and locations that must be *confirmed*, not guessed. It produces the values every later task consumes.

**Files:**
- Create: `docs/anthropic-dpa.md`

**Interfaces:**
- Consumes: nothing.
- Produces: confirmed values for each sub-processor's legal entity name, processing location and jurisdiction, consumed as literal strings by Task 2's `SUBPROCESSORS` array.

- [ ] **Step 1: Confirm the Anthropic account facts**

Open the Anthropic Console for the organisation used for this project and record:
- the organisation id and the account email that accepted the terms;
- whether the plan is **Commercial** (not Consumer) — this is what makes the Commercial Terms, and therefore the DPA, the governing agreement;
- **which Anthropic entity** the agreement is with. The DPA says the importer is "the Anthropic entity that executed the Agreement" and Anthropic Ireland Limited serves the EU; for a UK controller this decides whether the UK IDTA or the bare EU SCCs is the operative route.

If the plan is Consumer rather than Commercial, **stop and report** — the DPA is not incorporated and the premise of this plan fails.

- [ ] **Step 2: Archive the two documents**

Save PDFs of https://www.anthropic.com/legal/commercial-terms and https://www.anthropic.com/legal/data-processing-addendum, and note where they are stored (they are versioned by effective date, and the live pages change without notice). Record the effective dates you actually see — expected Commercial Terms 17 Jun 2025 and DPA 24 Feb 2025; **if they differ, record what you saw and flag it**, because a changed DPA may change the transfer route.

- [ ] **Step 3: Confirm each other sub-processor's location**

These become literal strings in Task 2, so confirm rather than recall:
- **Supabase** — the *live* project's region, read from the Supabase dashboard (session memory says `eu-west-1`/Ireland; confirm it). Record both the storage region and that Supabase, Inc. is US-incorporated — storage in Ireland does not by itself mean no transfer occurs, because support and administrative access can.
- **Cloudflare** — Workers execute across a global edge network. Record that honestly; do not pin it to one country.
- **Twilio** — the app sends via `api.twilio.com` (US1), already recorded in `CLAUDE.md`. Confirm and record as a US transfer.
- **Plaid** — Plaid Financial Ltd, FCA-authorised, FRN 804718 (per `config/bank-feed.ts`). UK.
- **Stripe** — confirm the contracting entity for a UK business.

- [ ] **Step 4: Write `docs/anthropic-dpa.md`**

Follow the shape of `docs/consent-withdrawal.md`: a status line, then what was decided, the evidence, and what stays open. It must contain:

1. **Status** — "DPA in place by incorporation; Anthropic is a `planned` sub-processor and processes nothing today."
2. **The table of terms** from the spec's §1 (terms accepted, DPA, transfer mechanism, training prohibition, API retention, post-termination deletion, data-subject-request assistance, sub-processor authorisation).
3. **Account evidence** from Steps 1–2.
4. **The recurring obligation, with an owner.** Anthropic's sub-processor list carries a 15-day written objection window (DPA §C.1/§C.3) and **no subscription mechanism**, so watching https://www.anthropic.com/subprocessors is a named manual task. State the cadence and who owns it — an objection right nobody watches for is theoretical.
5. **The Art. 30 record-of-processing line** for this activity: purpose (parsing bank and CIS statements to prepare a CIS refund claim), categories of data (financial transaction data; deliberately *no* identity fields), recipient, transfer safeguard, retention.
6. **Retention and the ZDR follow-up** — 30-day default is the current posture and is lawful; ZDR is a follow-up that tightens it. Record the consequence: **Claude Fable 5 requires 30-day retention and returns `400 invalid_request_error` under ZDR**, so a ZDR organisation must parse with an Opus- or Sonnet-tier model.
7. **What this does not authorise** — the transport is still unwired; flipping the entry to `active` is a deliberate act now enforced by CI.

- [ ] **Step 5: Verify every relative link resolves**

Run: `grep -oE '\]\([^)#][^)]*\)' docs/anthropic-dpa.md | tr -d '])' | sed 's/^(//' | while read -r p; do case "$p" in http*) continue;; esac; [ -e "docs/$p" ] || [ -e "$p" ] || echo "BROKEN: $p"; done`
Expected: no output.

- [ ] **Step 6: Commit**

```bash
git add docs/anthropic-dpa.md
git commit -m "docs(privacy): record the Anthropic DPA evidence and its recurring obligations"
```

---

### Task 2: `config/subprocessors.ts` — the source of truth

TDD: the test comes first and fails because the module does not exist.

**Files:**
- Create: `config/subprocessors.test.ts`
- Create: `config/subprocessors.ts`

**Interfaces:**
- Consumes: the confirmed strings from Task 1.
- Produces, for Tasks 3 and 4:
  - `type SubprocessorStatus = "active" | "planned"`
  - `type Jurisdiction = "uk" | "adequate" | "third-country"`
  - `type Subprocessor = { name: string; purpose: string; location: string; jurisdiction: Jurisdiction; transferMechanism: string | null; status: SubprocessorStatus }`
  - `const SUBPROCESSORS: readonly Subprocessor[]`
  - `function subprocessorsByStatus(status: SubprocessorStatus): Subprocessor[]`
  - `function requiresTransferSafeguard(entry: Subprocessor): boolean`
  - `const ANTHROPIC_NAME: string` — the exact `name` of the Anthropic entry, exported so Task 3's gate matches on a constant instead of a duplicated literal.

- [ ] **Step 1: Write the failing test**

Create `config/subprocessors.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  ANTHROPIC_NAME,
  requiresTransferSafeguard,
  SUBPROCESSORS,
  type Subprocessor,
  subprocessorsByStatus,
} from "./subprocessors";

describe("SUBPROCESSORS", () => {
  it("is non-empty and has at least one active entry", () => {
    // Guards against every assertion below passing vacuously on an empty list —
    // the same trap the RECONCILIATION_LEAK_MARKERS non-empty test exists for.
    expect(SUBPROCESSORS.length).toBeGreaterThan(0);
    expect(subprocessorsByStatus("active").length).toBeGreaterThan(0);
  });

  it("gives every entry a name, purpose and location", () => {
    // These three are what a data subject reads. An empty one renders a blank
    // bullet on a published legal page rather than failing anything.
    const incomplete = SUBPROCESSORS.filter(
      (entry) => !entry.name.trim() || !entry.purpose.trim() || !entry.location.trim(),
    ).map((entry) => entry.name || "(unnamed)");

    expect(incomplete).toEqual([]);
  });

  it("names a transfer mechanism for exactly the third-country entries", () => {
    // UK GDPR Art. 44: a third-country transfer needs a safeguard, and naming
    // one for a UK/adequate recipient overstates what is happening. Both
    // directions are wrong, so this is an equivalence, not a one-way check.
    const wrong = SUBPROCESSORS.filter(
      (entry) =>
        (entry.jurisdiction === "third-country") !== (entry.transferMechanism !== null),
    ).map((entry) => entry.name);

    expect(wrong).toEqual([]);
  });

  it("agrees with requiresTransferSafeguard", () => {
    for (const entry of SUBPROCESSORS) {
      expect(requiresTransferSafeguard(entry)).toBe(
        entry.jurisdiction === "third-country",
      );
    }
  });

  it("lists Anthropic exactly once, under the exported name", () => {
    // Task 3's gate matches the tree against ANTHROPIC_NAME. A rename here that
    // did not update the entry would silently disarm that gate.
    const matches = SUBPROCESSORS.filter((entry) => entry.name === ANTHROPIC_NAME);

    expect(matches).toHaveLength(1);
  });

  it("has no duplicate names", () => {
    const names = SUBPROCESSORS.map((entry) => entry.name);

    expect(names).toEqual([...new Set(names)]);
  });

  it("partitions cleanly by status", () => {
    const active = subprocessorsByStatus("active");
    const planned = subprocessorsByStatus("planned");

    expect(active.length + planned.length).toBe(SUBPROCESSORS.length);
    expect(active.every((e: Subprocessor) => e.status === "active")).toBe(true);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run config/subprocessors.test.ts`
Expected: FAIL — cannot resolve `./subprocessors`.

- [ ] **Step 3: Write `config/subprocessors.ts`**

Match `config/bank-feed.ts`'s comment density — the *why* is the point here. Use the values confirmed in Task 1; the literals below are the expected shape, and any that Task 1 contradicted must be replaced with what was confirmed.

```ts
/**
 * ============================================================================
 *  SUB-PROCESSORS — THE NAMED DISCLOSURE BEHIND app/privacy/page.tsx
 * ============================================================================
 *
 *  UK GDPR Art. 13(1)(e)/(f): a data subject is entitled to know the recipients
 *  of their personal data and whether it leaves the UK. app/privacy/page.tsx
 *  RENDERS FROM THIS LIST rather than hard-coding a second copy in JSX, so the
 *  page a customer reads and the CI gate in test/subprocessors-gate.test.ts
 *  cannot disagree about who processes what.
 *
 *  ----------------------------------------------------------------------------
 *  WHY `status` EXISTS — the trap this file is shaped around:
 *
 *  Most of this stack is BUILT BUT DARK. BILLING_ENABLED and BANK_FEED_ENABLED
 *  both default false, neither flow is mounted, and lib/statement-parse/ has no
 *  transport at all. The previous role-based list named "our payment processor"
 *  and "our FCA-regulated Open Banking provider" as CURRENT recipients anyway —
 *  a privacy policy overstating who receives customer data.
 *
 *  Naming Anthropic as a current recipient would repeat that in the alarming
 *  direction: it would tell a subcontractor their bank statements go to a US AI
 *  vendor when nothing sends them anywhere. Wrong in the reassuring direction is
 *  a compliance gap; wrong in the alarming direction is still a false statement,
 *  and it costs the page the credibility that makes it worth reading.
 *
 *  So `planned` means: contracted, or built, but processing NO customer data
 *  yet. Flipping an entry to `active` is a deliberate act — and for Anthropic it
 *  is now ENFORCED: test/subprocessors-gate.test.ts fails if a transport enters
 *  the tree while the entry still says `planned`.
 *  ----------------------------------------------------------------------------
 */

/** `planned` = contracted or built, but processing no customer data yet. */
export type SubprocessorStatus = "active" | "planned";

/**
 * Adequacy posture, which decides whether an Art. 44 safeguard is required.
 *
 * `adequate` covers recipients in a jurisdiction the UK has recognised
 * (e.g. the EEA). Note that storage inside an adequate jurisdiction does NOT by
 * itself make a vendor `adequate`: a US-incorporated parent with support access
 * to that storage is still transferring. Where that applies we record
 * `third-country` and name the safeguard — over-disclosing a safeguard is safe,
 * whereas under-disclosing one is the Art. 13(1)(f) gap this file closes.
 */
export type Jurisdiction = "uk" | "adequate" | "third-country";

export type Subprocessor = {
  /** Legal entity name, as it should appear to a data subject. */
  name: string;
  /** What it does for us, in the plain English the privacy page renders. */
  purpose: string;
  /** Where the data is processed. Prose, because "global edge network" is the honest answer for some. */
  location: string;
  jurisdiction: Jurisdiction;
  /** The Art. 44 safeguard. Non-null iff `jurisdiction === "third-country"`. */
  transferMechanism: string | null;
  status: SubprocessorStatus;
};

/**
 * Exported so the CI gate matches on a constant rather than a second copy of
 * the string. A rename that missed the gate would disarm it silently.
 */
export const ANTHROPIC_NAME = "Anthropic PBC";

/** The standard safeguard for our US recipients: EU SCCs plus the UK addendum. */
const SCCS_PLUS_UK_ADDENDUM =
  "Standard Contractual Clauses with the UK International Data Transfer Addendum";

export const SUBPROCESSORS: readonly Subprocessor[] = [
  {
    name: "Supabase, Inc.",
    purpose: "Database and private storage for the documents you upload",
    location: "Ireland (data stored in the EU; US-incorporated provider)",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "active",
  },
  {
    name: "Cloudflare, Inc.",
    purpose: "Website hosting and request routing",
    location: "Global edge network",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "active",
  },
  {
    name: "Twilio Inc.",
    purpose: "Sending you SMS and WhatsApp messages",
    location: "United States",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "active",
  },
  {
    name: ANTHROPIC_NAME,
    purpose: "Reading your bank and CIS statements to draft your claim",
    location: "United States",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "planned",
  },
  {
    name: "Plaid Financial Ltd",
    purpose: "Connecting to your bank through FCA-regulated Open Banking",
    location: "United Kingdom",
    jurisdiction: "uk",
    transferMechanism: null,
    status: "planned",
  },
  {
    name: "Stripe Payments UK, Ltd.",
    purpose: "Taking the one-off fee when you file",
    location: "United Kingdom",
    jurisdiction: "uk",
    transferMechanism: null,
    status: "planned",
  },
];

/** Entries with the given status, in declaration order. */
export function subprocessorsByStatus(
  status: SubprocessorStatus,
): Subprocessor[] {
  return SUBPROCESSORS.filter((entry) => entry.status === status);
}

/** Whether this recipient needs an Art. 44 transfer safeguard named. */
export function requiresTransferSafeguard(entry: Subprocessor): boolean {
  return entry.jurisdiction === "third-country";
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run config/subprocessors.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add config/subprocessors.ts config/subprocessors.test.ts
git commit -m "feat(privacy): add config/subprocessors.ts as the named sub-processor source of truth"
```

---

### Task 3: The CI gate — transport implies disclosure

**Files:**
- Create: `test/subprocessors-gate.test.ts`

**Interfaces:**
- Consumes: `SUBPROCESSORS`, `ANTHROPIC_NAME` from Task 2.
- Produces: nothing consumed by later tasks. Its assertion about `app/privacy/page.tsx` importing the config is what Task 4 must then satisfy — so this test will fail until Task 4 lands, which is intended and called out in Step 3 below.

- [ ] **Step 1: Write the gate test**

Create `test/subprocessors-gate.test.ts`. Note it reads files rather than rendering the page — matching `test/migrations.test.ts`, and robust because the page is a server component whose imports pull in client hooks.

```ts
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ANTHROPIC_NAME, SUBPROCESSORS } from "../config/subprocessors";

/**
 * Repo-hygiene guard over the sub-processor disclosure — not domain logic, which
 * is why it lives in test/ alongside migrations.test.ts rather than in config/.
 *
 * WHY THIS EXISTS: the moment lib/statement-parse/ gains a transport, Anthropic
 * becomes a processor of a customer's financial data, and app/privacy/page.tsx
 * becomes wrong. Nothing else would catch it — the parse library is already
 * fully tested, so wiring a route to it keeps `npm test` green while silently
 * making the published privacy policy a false statement. That failure is
 * invisible in review precisely because the diff that causes it looks like
 * ordinary feature work.
 *
 * `npm test` runs in ci.yml, in deploy.yml's verify job, and in /pre-pr — so
 * asserting here catches it at the earliest cheap point.
 */
const repoFile = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8");

const packageJson = repoFile("package.json");
const privacyPage = repoFile("app/privacy/page.tsx");

/** Non-test TypeScript under app/ and lib/ — where a transport would have to live. */
function sourceFiles(): string[] {
  return ["app", "lib"].flatMap((root) => {
    const dir = fileURLToPath(new URL(`../${root}`, import.meta.url));
    return readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
      .map((name) => join(dir, name));
  });
}

/**
 * Does an Anthropic transport exist anywhere in the tree?
 *
 * Checks the dependency AND the source, because THE DEPENDENCY ALONE IS NOT
 * ENOUGH: a transport written with plain `fetch` against api.anthropic.com needs
 * no package at all, and that is a perfectly natural way to write it on Workers.
 * A package.json-only check would sail straight past the exact case this gate
 * exists to catch.
 *
 * Deliberately broad. A false positive costs one line in
 * config/subprocessors.ts; a false negative publishes a privacy policy that
 * omits a recipient of a customer's bank statements.
 */
function anthropicTransportExists(): boolean {
  if (/"@anthropic-ai\/[\w-]+"\s*:/.test(packageJson)) return true;

  return sourceFiles().some((file) => {
    const source = readFileSync(file, "utf8");
    return (
      source.includes("@anthropic-ai/") || source.includes("api.anthropic.com")
    );
  });
}

describe("sub-processor disclosure", () => {
  it("has entries to check", () => {
    // Without this, every assertion below passes on an empty list.
    expect(SUBPROCESSORS.length).toBeGreaterThan(0);
  });

  it("marks Anthropic active once a transport exists", () => {
    const anthropic = SUBPROCESSORS.find((entry) => entry.name === ANTHROPIC_NAME);
    expect(anthropic).toBeDefined();

    if (!anthropicTransportExists()) {
      // No transport yet: `planned` is the accurate state, and saying otherwise
      // would tell a customer their statements are sent somewhere they are not.
      expect(anthropic?.status).toBe("planned");
      return;
    }

    // A transport exists — the disclosure must have caught up. If this fails,
    // the fix is NOT to delete the assertion: set the entry to "active" and
    // check the privacy copy still reads correctly for a live recipient.
    expect(anthropic?.status).toBe("active");
  });

  it("renders the privacy page from the config, not a second hard-coded copy", () => {
    // A hand-kept list in JSX is how the page and this gate would drift apart.
    expect(privacyPage).toMatch(/from "@\/config\/subprocessors"/);
  });

  it("no longer carries the role-based sharing list it replaced", () => {
    // These three named a recipient by role, and two of them named recipients
    // that process nothing. Their return would mean the disclosure regressed.
    for (const stale of [
      "our hosting and database provider",
      "our payment processor",
      "our FCA-regulated Open Banking provider;",
    ]) {
      expect(privacyPage).not.toContain(stale);
    }
  });

  it("states a last-updated date that cannot drift on its own", () => {
    // A dynamically-rendered `new Date()` advances the policy's "last updated"
    // date with no policy change — and that date is the evidence of when this
    // disclosure was published.
    expect(privacyPage).not.toMatch(/const LAST_UPDATED =\s*new Date\(\)/);
  });
});
```

- [ ] **Step 2: Run the gate test**

Run: `npx vitest run test/subprocessors-gate.test.ts`
Expected: the first two tests PASS; the last three FAIL, because `app/privacy/page.tsx` has not been changed yet. This is the correct red state — Task 4 makes them pass.

- [ ] **Step 3: Commit the red gate**

Committing a knowingly-failing test is deliberate here: it is the specification for Task 4, and the two tasks land in one PR. If you prefer a green tree at every commit, do Tasks 3 and 4 as a single commit at the end of Task 4.

```bash
git add test/subprocessors-gate.test.ts
git commit -m "test(privacy): gate the sub-processor disclosure on the transport existing"
```

---

### Task 4: The privacy page — two sections, transfers, frozen date

**Files:**
- Modify: `app/privacy/page.tsx` (lines 21-28, 155-173, and add one section)

**Interfaces:**
- Consumes: `subprocessorsByStatus`, `requiresTransferSafeguard`, `type Subprocessor` from Task 2.
- Produces: satisfies Task 3's three failing assertions.

- [ ] **Step 1: Freeze `LAST_UPDATED`**

Replace lines 21-28. The current code computes `new Date()` at module scope with a comment claiming build time — but these pages are dynamically server-rendered, so the date advances on its own.

```tsx
/**
 * Bumped BY HAND when this policy changes — deliberately not `new Date()`.
 *
 * These pages are dynamically server-rendered, so a computed date would advance
 * on every deploy with no policy change. On a legal page that date is the
 * evidence of when a disclosure was published, so it has to be a decision.
 */
const LAST_UPDATED = "3 August 2026";
```

- [ ] **Step 2: Add the import**

Add to the import block at the top of the file:

```tsx
import {
  requiresTransferSafeguard,
  type Subprocessor,
  subprocessorsByStatus,
} from "@/config/subprocessors";
```

- [ ] **Step 3: Add a row renderer above the component**

```tsx
/**
 * One sub-processor as a list item: who, what for, where, and — for a
 * third-country recipient — the safeguard that covers the transfer.
 */
function SubprocessorItem({ entry }: { entry: Subprocessor }) {
  return (
    <li>
      <strong>{entry.name}</strong> — {entry.purpose}. Processed in{" "}
      {entry.location}.
      {requiresTransferSafeguard(entry) && entry.transferMechanism
        ? ` Covered by ${entry.transferMechanism}.`
        : null}
    </li>
  );
}
```

- [ ] **Step 4: Replace the sharing section**

Replace the whole `{/* ── 5. Who we share it with ── */}` section (lines 155-173), removing the line-162 `TODO` since it is now resolved.

```tsx
      {/* ── 5. Who we share it with ─────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">Who we share it with</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          We share your data only with the service providers who help us run
          Quibo, and only so they can do that job for us. These are the ones
          handling your data today:
        </p>
        <ul className="text-muted-foreground mt-4 max-w-xl list-disc space-y-2 pl-5">
          {subprocessorsByStatus("active").map((entry) => (
            <SubprocessorItem key={entry.name} entry={entry} />
          ))}
        </ul>

        <h3 className="mt-8 text-lg font-semibold">Planned, but not in use yet</h3>
        <p className="text-muted-foreground mt-3 max-w-xl">
          These are the providers we have lined up for features that
          haven&apos;t launched. They hold none of your data today, and
          we&apos;ll update this page before any of them do:
        </p>
        <ul className="text-muted-foreground mt-4 max-w-xl list-disc space-y-2 pl-5">
          {subprocessorsByStatus("planned").map((entry) => (
            <SubprocessorItem key={entry.name} entry={entry} />
          ))}
        </ul>

        <p className="text-muted-foreground mt-4 max-w-xl">
          We <strong>never sell your data</strong>. And your refund is always
          paid into your own bank account — it is never nominated to us.
        </p>
      </section>
```

- [ ] **Step 5: Add the international-transfers section**

Insert immediately after the sharing section, before `{/* ── 6. How long we keep it ── */}`. This closes a UK GDPR Art. 13(1)(f) gap that exists today, independent of Anthropic.

```tsx
      {/* ── 5b. Where your data goes ────────────────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">Where your data goes</h2>
          <p className="text-muted-foreground mt-3 max-w-xl">
            Some of the providers above are based outside the UK, or are
            US-owned, which means your data can be transferred abroad. Where
            that happens we rely on the safeguards UK data protection law
            requires — the Standard Contractual Clauses together with the UK
            International Data Transfer Addendum — so your data keeps the same
            protection it has here.
          </p>
          <p className="text-muted-foreground mt-4 max-w-xl">
            The list above says which provider that applies to. If you&apos;d
            like a copy of the safeguards for any of them, email us at{" "}
            <a
              href="mailto:hello@quibo.co.uk"
              className="underline underline-offset-4"
            >
              hello@quibo.co.uk
            </a>
            .
          </p>
        </div>
      </section>
```

- [ ] **Step 6: Leave the retention `TODO` untouched**

Do **not** fill in the period at what is now roughly line 181. It depends on the HMRC enquiry window and is Aaron's call; an invented figure on a published policy is worse than an acknowledged gap.

- [ ] **Step 7: Run the full suite, typecheck and lint**

```bash
npm test
npm run typecheck
rtk proxy npm run lint
```
Expected: all green, including Task 3's five gate assertions.

- [ ] **Step 8: Verify the page renders**

```bash
npm ci        # Turbopack will not resolve from the parent checkout
npm run build
```
Expected: build succeeds. Then `npm run dev` and open http://localhost:3000/privacy — confirm both lists render, the planned list is visibly separated, and the date reads "3 August 2026".

- [ ] **Step 9: Commit**

```bash
git add app/privacy/page.tsx
git commit -m "feat(privacy): name sub-processors, disclose transfers, freeze the policy date"
```

---

### Task 5: The one marketing claim that contradicts the disclosure

**Scope note — read before starting.** `app/page.tsx:49` is the single claim that directly contradicts the new `planned` disclosure on the customer's own journey, so it is the only one fixed here. `app/about/page.tsx` carries a whole section built on the same premise (its `metadata.description`, the heading "How the AI does the heavy lifting", the line "The AI does the digging and the maths", and all four `AI_STEPS` entries — two of which, categorisation and the "only asks when it's unsure" clarification loop, describe features that do not exist even as a library). Rewriting that is a product-positioning decision in the owner's voice, not a compliance fix, and it is deliberately **excluded** from this plan — see the follow-up section at the end.

**Files:**
- Modify: `app/page.tsx:49`

**Interfaces:**
- Consumes: nothing. Produces: nothing.

- [ ] **Step 1: Change the tense**

The claim sits in the same sentence as an Open Banking claim already written in the future tense, so match it. Replace line 49:

```tsx
    body: "Send us your bank statements and our AI will read every transaction to find the expenses you can claim. Both the AI review and a one-tap bank connection via UK Open Banking are coming soon.",
```

- [ ] **Step 2: Confirm no other present-tense claim remains on the homepage**

Run: `grep -n -i -e 'our AI' -e 'the AI' app/page.tsx`
Expected: only the line you just edited, and it reads "will read".

- [ ] **Step 3: Run the suite and lint**

```bash
npm test
rtk proxy npm run lint
```
Expected: green.

- [ ] **Step 4: Commit**

```bash
git add app/page.tsx
git commit -m "fix(copy): put the homepage AI review claim in the future tense"
```

---

### Task 6: Documentation

**Files:**
- Modify: `CLAUDE.md` (append to the "Corrections & gotchas" list)
- Modify: `.claude/rules/document-intake.md` (the ⛔ block)

**Interfaces:**
- Consumes: the file paths created in Tasks 1-3. Produces: nothing.

- [ ] **Step 1: Add two corrections entries to `CLAUDE.md`**

Append to the bullet list in "Corrections & gotchas", matching the existing Trap → why it silently breaks → do instead shape:

```markdown
- **Naming a built-but-dark vendor as a current recipient in [app/privacy/page.tsx](app/privacy/page.tsx)** — the old role-based list named "our payment processor" and "our FCA-regulated Open Banking provider" as recipients while `BILLING_ENABLED` and `BANK_FEED_ENABLED` were both false and neither flow was mounted, so the policy claimed sharing that wasn't happening. Doing the same for Anthropic is worse, not better: it tells a subbie their bank statements go to a US AI vendor when `lib/statement-parse/` transmits nothing. Wrong in the reassuring direction is a compliance gap; wrong in the alarming direction is still a false statement on the one page a data subject relies on, and **nothing fails** — the copy renders, every test passes. Add the vendor to [config/subprocessors.ts](config/subprocessors.ts) as `planned`, and let [test/subprocessors-gate.test.ts](test/subprocessors-gate.test.ts) force it to `active` when a transport actually lands.
- **Hunting for a signed Anthropic DPA** — there isn't one to chase, and looking for a signature flow reads like a blocker that doesn't exist. The DPA (eff. 24 Feb 2025) is incorporated **by reference** into the Commercial Terms (eff. 17 Jun 2025), and already carries both the EU SCCs and the UK IDTA (ICO template v B.1.0), so accepting the Commercial Terms is what puts it in place. What *does* need doing is evidencing it and watching the sub-processor list — the 15-day objection window in DPA §C.1/§C.3 has **no subscription mechanism**, so it's a manual recurring check. See [docs/anthropic-dpa.md](docs/anthropic-dpa.md).
```

- [ ] **Step 2: Repoint the gate in `.claude/rules/document-intake.md`**

Replace the ⛔ block (around line 55) with:

```markdown
> ⛔ **The DPA is in place; the transport is still deliberately unwired.** Anthropic's DPA is
> incorporated by reference into the Commercial Terms and carries the EU SCCs plus the UK IDTA —
> evidence and the recurring sub-processor check live in [docs/anthropic-dpa.md](../../docs/anthropic-dpa.md).
> Anthropic is listed in [config/subprocessors.ts](../../config/subprocessors.ts) as **`planned`**,
> which is accurate only while nothing here transmits. Wiring a transport therefore means flipping
> that entry to `active` in the same change — [test/subprocessors-gate.test.ts](../../test/subprocessors-gate.test.ts)
> fails CI if you don't. Optional but recommended first: zero data retention (see the doc; note a
> ZDR org must parse with an Opus- or Sonnet-tier model, as Fable 5 requires 30-day retention).
```

- [ ] **Step 3: Verify the relative links resolve from the rule file**

Run: `cd .claude/rules && for p in ../../docs/anthropic-dpa.md ../../config/subprocessors.ts ../../test/subprocessors-gate.test.ts; do [ -e "$p" ] || echo "BROKEN: $p"; done; cd -`
Expected: no output.

- [ ] **Step 4: Run the suite and lint, then commit**

```bash
npm test
rtk proxy npm run lint
git add CLAUDE.md .claude/rules/document-intake.md
git commit -m "docs: record the sub-processor gate and the auto-incorporated Anthropic DPA"
```

---

### Task 7: Final verification and PR

- [ ] **Step 1: Run the whole gauntlet**

```bash
npm test
npm run typecheck
rtk proxy npm run lint
npm run build
```
Expected: all four green. `npm run build` needs `npm ci` in this worktree first.

- [ ] **Step 2: Confirm the gate actually gates**

This proves the assertion is load-bearing rather than decorative. Both detection paths must be proven — the source scan especially, since a `fetch`-based transport is the likely shape on Workers and needs no dependency.

```bash
# Path 1 — the dependency.
npm pkg set 'dependencies.@anthropic-ai/sdk'='^0.0.0'
npx vitest run test/subprocessors-gate.test.ts   # EXPECT: "marks Anthropic active…" FAILS
npm pkg delete 'dependencies.@anthropic-ai/sdk'
git diff --exit-code package.json                # EXPECT: no diff

# Path 2 — a dependency-free transport in the source.
printf 'export const url = "https://api.anthropic.com/v1/messages";\n' > lib/statement-parse/_gate-probe.ts
npx vitest run test/subprocessors-gate.test.ts   # EXPECT: "marks Anthropic active…" FAILS
rm lib/statement-parse/_gate-probe.ts

# Both reverted — the gate must be green again.
npx vitest run test/subprocessors-gate.test.ts   # EXPECT: green
git status --short                               # EXPECT: no stray files
```

If either path does **not** fail, the gate is decorative — stop and fix it before opening the PR.

- [ ] **Step 3: Push and mark the PR ready**

```bash
git push
gh pr ready 198
```

---

## Deliberately excluded, and why

**The `app/about/page.tsx` AI narrative.** Its `metadata.description`, the section heading "How the AI does the heavy lifting", the line "The AI does the digging and the maths", and all four `AI_STEPS` entries describe AI capability in the present tense. Two of those entries — "Sorts the work costs from the rest" and "Only asks when it's unsure" — describe a categorisation and clarification loop that is **not built at all**, not merely unwired; `.claude/rules/document-intake.md` records that there is no categorise pass. Only "Drafts the paperwork" is largely real, via the paper-post PDF flow.

Correcting that is a rewrite of the product's positioning, needs the owner's voice, and belongs in its own PR with its own review. Bundling it into a sub-processor disclosure change would hide a significant product decision inside a compliance diff. It is raised in the design spec's *Adjacent finding* section and should be tracked as a follow-up.

**Zero data retention.** A follow-up that tightens the Anthropic row later; the 30-day default is lawful and nothing here waits on it.

**The retention period** on `app/privacy/page.tsx`. Still a `TODO`, pending Aaron on the HMRC enquiry window.
