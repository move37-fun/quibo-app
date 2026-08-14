# Categorise Wiring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire the existing pure categorise library to a real transport, table and route, and make its proposals reach the live-questions flow — so a real customer is asked real questions about their own merchants instead of only the unconditional use-of-home one.

**Architecture:** Mirrors the statement-parse transport exactly. A default-closed env flag gates a thin `lib/anthropic/` sender; an append-only `categorise_proposals` table stores one row per merchant group per attempt; an admin route reads the batch's reconciled statements, groups money-out, transmits, validates and persists. A shared pure summariser turns those append-only rows into one verdict, so the route, the questions page and the admin UI cannot disagree. The customer-facing questions page then loads proposals instead of passing `[]`.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, Vitest, Supabase (service-role only), `@anthropic-ai/sdk`, Biome.

**Scope:** This is the spec's **Phase 1 and Phase 2** only ([docs/superpowers/specs/2026-08-10-categorise-wiring-and-recompute-design.md](../specs/2026-08-10-categorise-wiring-and-recompute-design.md)). Phase 3 — `lib/recompute/` and the authorisation view — gets its own plan, written after this lands, because its task boundaries depend on the proposal-loading interface Task 7 actually produces. This plan's own deliverable is complete and shippable without it: after Task 8, real AI-derived proposals reach a real customer's questions.

---

## Global Constraints

- **Spelling: British English** in all prose, comments, commit messages and our own identifiers (`categorise`, `normalise`, `behaviour`, `licence` noun). Never respell an external identifier — `authorization` headers, `organizeImports`, npm names stay as their source has them.
- **Never send a sampling parameter.** `temperature`, `top_p`, `top_k` are removed on Opus 5 and any of them returns a 400. Control variance through the prompt and `output_config.effort`.
- **Never tell the model what the downstream checks are.** Assert against `CATEGORISE_LEAK_MARKERS` in [lib/expense-categorise/protocol.ts](../../../lib/expense-categorise/protocol.ts).
- **Audit metadata carries no figures and no merchant narrative.** A `merchantKey` is transcribed customer narrative.
- **`lib/expense-categorise/` stays pure** — no network, no secrets, no `server-only`. The transport lives in `lib/anthropic/`.
- **Every new table:** RLS on with **no policies**, `revoke all … from anon, authenticated`, append-only trigger, no FK on `lead_id`.
- **Migration versions are unique 14-digit prefixes.** A duplicate passes CI and breaks `db push` at deploy. Only one branch touches `quibo-test` at a time.
- **Run before every commit:** `npm test`, `npm run typecheck`, `npm run lint`. No green, no commit.
- **Branch off `develop`, PR into `develop`.** Never commit to `develop`/`main`.

## Prerequisite — `leads.tax_year`, and a decision that is not ours

`categorise_proposals` needs a tax year, and **`BatchRow` does not carry one** (it is `{ id, leadId, files }`). The only source is `leads.tax_year`, which is **nullable**.

Task 5 therefore **refuses with 409 `lead_missing_tax_year`** rather than stamping a guessed year — the same posture `POST /api/dashboard/answers` already takes, and for the same reason: a subbie can claim four years back, the UI never displays the year, so a misattribution is invisible. **Do not add a fallback to the current year anywhere in this plan.**

The consequence, stated plainly: **a lead with no tax year cannot be categorised and cannot answer questions.** Calculator leads have one; cohort and Meta-import leads may not, so this bites hardest on the First-20 cohort. Closing that gap needs Gabriel's decision — require a tax year at every capture path and backfill, or ask the customer once inside the dashboard — and it is tracked as its own Things task. This plan does not decide it, and nothing here regresses if it is decided later.

---

## File Structure

**Create:**
- `config/expense-categorise.ts` — the transport gate. One exported flag.
- `lib/anthropic/categorise-groups.ts` — the sender. Assembles, sends, returns raw text.
- `lib/anthropic/categorise-groups.test.ts`
- `supabase/migrations/20260811090000_categorise_proposals.sql` — the table.
- `supabase/migrations/20260811090100_audit_categorise_proposed_vocabulary.sql` — column comment only.
- `lib/bank-statements/proposal-store.ts` — append + read back. Server-side.
- `lib/bank-statements/proposal-store.test.ts`
- `lib/bank-statements/proposal-status.ts` — the shared pure summariser.
- `lib/bank-statements/proposal-status.test.ts`
- `app/api/admin/bank-statements/[batchId]/categorise/route.ts`
- `app/api/admin/bank-statements/[batchId]/categorise/route.test.ts`
- `components/admin/CategoriseButton.tsx`

**Modify:**
- `lib/admin/audit.ts` — add `categorise_proposed` to `AuditAction`.
- `lib/bank-statements/store.ts` — add `listBatchIdsForLead` to the interface and both implementations.
- `app/admin/leads/[id]/page.tsx` — mount the button in the Bank statements card.
- `app/dashboard/questions/page.tsx` — load proposals instead of `[]`.
- `CLAUDE.md`, `.claude/rules/document-intake.md` — the "UNWIRED" claims stop being true at Task 8.

**Why these boundaries:** the store (I/O) is split from the summariser (pure rules) because the rules are the load-bearing part and must be testable without a database — the same split `parsed-store.ts` / `parsed-status.ts` already uses. The summariser is its own file, not a route helper, because three surfaces consume it and a second copy would drift about whether to re-send a customer's data.

---

### Task 1: The gate and the transport

**Files:**
- Create: `config/expense-categorise.ts`
- Create: `lib/anthropic/categorise-groups.ts`
- Test: `lib/anthropic/categorise-groups.test.ts`

**Interfaces:**
- Consumes: `buildCategorisePrompt()`, `renderGroupsForPrompt(groups)`, `CATEGORISE_RESPONSE_SCHEMA`, `CATEGORISE_LEAK_MARKERS` from `@/lib/expense-categorise/protocol`; `MerchantGroup` from `@/lib/expense-categorise/types`; `readEnv` from `@/lib/env`.
- Produces:
  - `EXPENSE_CATEGORISE_ENABLED: boolean`
  - `CATEGORISE_MODEL: "claude-opus-5"`
  - `type CategoriseTransportResult = { ok: true; text: string; usage: { inputTokens: number; outputTokens: number } } | { ok: false; error: string }`
  - `sendGroupsForCategorise(input: { groups: readonly MerchantGroup[]; apiKey: string; client?: MessageCreator }): Promise<CategoriseTransportResult>`
  - `type MessageCreator = (params: Anthropic.MessageStreamParams) => Promise<unknown>`

- [ ] **Step 1: Write the failing test**

Create `lib/anthropic/categorise-groups.test.ts`:

```ts
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { CATEGORISE_LEAK_MARKERS } from "@/lib/expense-categorise/protocol";
import type { MerchantGroup } from "@/lib/expense-categorise/types";
import {
  CATEGORISE_MODEL,
  sendGroupsForCategorise,
} from "./categorise-groups";

const groups: readonly MerchantGroup[] = [
  {
    merchantKey: "screwfix",
    exampleDescription: "SCREWFIX DIRECT 1234",
    lines: [
      { date: "2025-06-02", description: "SCREWFIX DIRECT 1234", moneyOutPence: 4599 },
    ],
    totalPence: 4599,
  },
];

/** Capture the request the transport would send, and reply with `reply`. */
function spy(reply: unknown) {
  const calls: Anthropic.MessageStreamParams[] = [];
  const client = async (params: Anthropic.MessageStreamParams) => {
    calls.push(params);
    return reply;
  };
  return { calls, client };
}

const okReply = {
  stop_reason: "end_turn",
  content: [{ type: "text", text: '{"assignments":[]}' }],
  usage: { input_tokens: 11, output_tokens: 22 },
};

describe("sendGroupsForCategorise", () => {
  it("sends NO sampling parameter — any of the three is a 400 on Opus 5", async () => {
    const { calls, client } = spy(okReply);
    await sendGroupsForCategorise({ groups, apiKey: "k", client });
    const body = calls[0] as unknown as Record<string, unknown>;
    expect(body.temperature).toBeUndefined();
    expect(body.top_p).toBeUndefined();
    expect(body.top_k).toBeUndefined();
  });

  it("puts the instruction in a CACHEABLE prefix block and the groups after it", async () => {
    // The two-function split in protocol.ts exists so the unchanging taxonomy is
    // the cache prefix and the varying merchant batch sits after the breakpoint.
    // Collapsing them loses the cache on every request and nothing looks wrong.
    const { calls, client } = spy(okReply);
    await sendGroupsForCategorise({ groups, apiKey: "k", client });
    const content = calls[0].messages[0].content as {
      type: string;
      text: string;
      cache_control?: { type: string };
    }[];
    expect(content).toHaveLength(2);
    expect(content[0].cache_control).toEqual({ type: "ephemeral" });
    expect(content[0].text).toContain("sorting a sole trader's business bank transactions");
    expect(content[1].cache_control).toBeUndefined();
    expect(content[1].text).toContain("screwfix");
  });

  it("never leaks what the downstream checks are", async () => {
    const { calls, client } = spy(okReply);
    await sendGroupsForCategorise({ groups, apiKey: "k", client });
    const sent = (calls[0].messages[0].content as { text: string }[])
      .map((b) => b.text)
      .join("\n")
      .toLowerCase();
    for (const marker of CATEGORISE_LEAK_MARKERS) {
      expect(sent).not.toContain(marker);
    }
  });

  it("sends NO amount for any merchant — data minimisation", async () => {
    const { calls, client } = spy(okReply);
    await sendGroupsForCategorise({ groups, apiKey: "k", client });
    const sent = (calls[0].messages[0].content as { text: string }[])
      .map((b) => b.text)
      .join("\n");
    expect(sent).not.toContain("4599");
    expect(sent).not.toContain("45.99");
  });

  it("pins the model and returns text plus usage", async () => {
    const { calls, client } = spy(okReply);
    const result = await sendGroupsForCategorise({ groups, apiKey: "k", client });
    expect(calls[0].model).toBe(CATEGORISE_MODEL);
    expect(result).toEqual({
      ok: true,
      text: '{"assignments":[]}',
      usage: { inputTokens: 11, outputTokens: 22 },
    });
  });

  it("reports a refusal without touching content", async () => {
    const { client } = spy({
      stop_reason: "refusal",
      stop_details: { category: "other" },
    });
    const result = await sendGroupsForCategorise({ groups, apiKey: "k", client });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("refused");
  });

  it("names a truncation rather than passing partial JSON on", async () => {
    const { client } = spy({ stop_reason: "max_tokens", content: [] });
    const result = await sendGroupsForCategorise({ groups, apiKey: "k", client });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("max_tokens");
  });

  it("returns an error, never throws, when the SDK rejects", async () => {
    const client = async () => {
      throw new Error("boom");
    };
    const result = await sendGroupsForCategorise({ groups, apiKey: "k", client });
    expect(result).toEqual({
      ok: false,
      error: "Categorise request failed: boom",
    });
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npx vitest run lib/anthropic/categorise-groups.test.ts`
Expected: FAIL — `Cannot find module './categorise-groups'`.

- [ ] **Step 3: Write the gate**

Create `config/expense-categorise.ts`:

```ts
/**
 * ============================================================================
 *  AI EXPENSE CATEGORISE — GO-LIVE GATE
 * ============================================================================
 *
 *  Whether the admin-triggered categorise route is available. Mirrors
 *  config/ai-parse.ts (AI_PARSE_ENABLED): env-driven, unset ⇒ false, so every
 *  environment is dark by default and "on for staging" stays a separate
 *  decision from "on for production".
 *
 *  While false, POST /api/admin/bank-statements/[batchId]/categorise responds
 *  404 — the endpoint effectively does not exist, so no customer transaction
 *  narrative can be transmitted to a third-party model however it is reached.
 *
 *  DELIBERATELY SEPARATE FROM AI_PARSE_ENABLED. Parsing and categorising are
 *  two distinct disclosures with two distinct go-live decisions; one flag
 *  covering both would mean enabling parse silently enabled a second
 *  transmission.
 *
 *  NOT a substitute for EXPENSE_TAXONOMY_SIGNED_OFF either. That flag says the
 *  taxonomy is signed off; this one says we are permitted to transmit. Both
 *  must hold.
 *
 *  This gates the TRANSPORT only. lib/expense-categorise/ stays independently
 *  importable and its unit tests run regardless — the library is pure and
 *  sends nothing.
 * ----------------------------------------------------------------------------
 */

import { readEnv } from "@/lib/env";

/**
 * Global gate for the admin categorise route. Set the non-secret var
 * EXPENSE_CATEGORISE_ENABLED="true" per environment in wrangler.jsonc.
 * Staging first; production is a later, separate decision.
 */
export const EXPENSE_CATEGORISE_ENABLED =
  readEnv("EXPENSE_CATEGORISE_ENABLED") === "true";
```

- [ ] **Step 4: Write the transport**

Create `lib/anthropic/categorise-groups.ts`:

```ts
/**
 * The categorise transport — the second place a customer's financial data
 * leaves this system, after lib/anthropic/parse-statement.ts.
 *
 * Deliberately thin, like its sibling: it assembles a request, sends it, and
 * hands the raw text back. Every judgement about whether that text is
 * trustworthy stays in lib/expense-categorise/, which is pure and
 * independently tested. Nothing here interprets a category.
 *
 * ⛔ NEVER SEND A SAMPLING PARAMETER. temperature, top_p and top_k are removed
 * on Opus 5 and any of them returns a 400. A test asserts the request body
 * carries none of the three. Shape behaviour with the prompt and
 * output_config.effort.
 *
 * WHAT IS SENT: the merchant key, one example narrative and a transaction
 * count per group — never an amount, and never a balance. That is
 * `renderGroupsForPrompt`'s contract and the data-minimisation position
 * (UK GDPR Art. 5(1)(c)); a test asserts no amount appears in the body.
 */

import Anthropic from "@anthropic-ai/sdk";
import {
  buildCategorisePrompt,
  CATEGORISE_RESPONSE_SCHEMA,
  renderGroupsForPrompt,
} from "@/lib/expense-categorise/protocol";
import type { MerchantGroup } from "@/lib/expense-categorise/types";

/** Pinned model, matching PARSE_MODEL — Opus-tier is what a ZDR org requires. */
export const CATEGORISE_MODEL = "claude-opus-5" as const;

/**
 * Output ceiling. Far smaller than the parse transport's 64000: the response is
 * one short object per merchant, not a transcription of every transaction. Still
 * generous, because thinking is on by default on Opus 5 and max_tokens caps
 * thinking PLUS response text together.
 */
const MAX_TOKENS = 16000;

/**
 * Effort. `medium` rather than parse's `high`, and the reasoning differs:
 * parse has a hard automated oracle (the reconciliation gate) so its level was
 * swept empirically. This step has NO such oracle — a wrong category is caught
 * by the customer, not by arithmetic — so the level is set by the difficulty of
 * the question, which is narrow ("what does this merchant sell"). Record a
 * corpus if you change it.
 */
const EFFORT = "medium" as const;

/** The seam tests inject in place of the SDK. Typed as the SDK's own shape so a
 * misspelled field fails `tsc` rather than 400ing on the first real batch. */
export type MessageCreator = (
  params: Anthropic.MessageStreamParams,
) => Promise<unknown>;

export type CategoriseTransportResult =
  | {
      ok: true;
      text: string;
      usage: { inputTokens: number; outputTokens: number };
    }
  | { ok: false; error: string };

interface SendInput {
  groups: readonly MerchantGroup[];
  apiKey: string;
  /** Injected in tests; production uses the SDK. */
  client?: MessageCreator;
}

/** Shape we read off the final message, whether from the SDK or a stub. */
interface FinalMessage {
  stop_reason?: string;
  stop_details?: { type?: string; category?: string | null } | null;
  content?: { type: string; text?: string }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

function defaultClient(apiKey: string): MessageCreator {
  const anthropic = new Anthropic({ apiKey });
  return async (params) => {
    const stream = anthropic.messages.stream(params);
    return await stream.finalMessage();
  };
}

/**
 * Send one batch of merchant groups for classification. Returns raw model text —
 * NOT validated proposals. The caller passes the text to `categoriseGroups`.
 *
 * Every error string is an operator-facing diagnostic and never contains a
 * merchant narrative or an amount.
 */
export async function sendGroupsForCategorise(
  input: SendInput,
): Promise<CategoriseTransportResult> {
  const create = input.client ?? defaultClient(input.apiKey);

  let message: FinalMessage;
  try {
    message = (await create({
      model: CATEGORISE_MODEL,
      max_tokens: MAX_TOKENS,
      output_config: {
        effort: EFFORT,
        format: {
          type: "json_schema",
          schema: CATEGORISE_RESPONSE_SCHEMA,
        },
      },
      messages: [
        {
          role: "user",
          content: [
            // TWO BLOCKS, AND THE ORDER IS LOAD-BEARING. The instruction is the
            // cacheable prefix — one unchanging taxonomy read across many
            // batches — so the breakpoint goes after it and the varying merchant
            // list follows. Collapsing these into one block loses the cache on
            // every request, and nothing about the output looks wrong.
            {
              type: "text",
              text: buildCategorisePrompt(),
              cache_control: { type: "ephemeral" },
            },
            { type: "text", text: renderGroupsForPrompt(input.groups) },
          ],
        },
      ],
      // NO temperature / top_p / top_k. See the file header.
    })) as FinalMessage;
  } catch (error) {
    // Message only — never spread or serialise the error object; request context
    // can live on other properties and .message is the one guaranteed not to
    // carry it.
    const detail = error instanceof Error ? error.message : "unknown error";
    return { ok: false, error: `Categorise request failed: ${detail}` };
  }

  // stop_reason BEFORE content: on a refusal the array is empty or partial, so
  // an unconditional content[0] read throws.
  if (message.stop_reason === "refusal") {
    const category = message.stop_details?.category ?? "unspecified";
    return {
      ok: false,
      error: `The model refused to process this batch (category: ${category}).`,
    };
  }

  if (message.stop_reason === "max_tokens") {
    return {
      ok: false,
      error:
        "The response was truncated by the token ceiling (max_tokens) — the batch may have more merchants than one request can answer.",
    };
  }

  if (message.stop_reason !== "end_turn") {
    return {
      ok: false,
      error: `The model stopped unexpectedly (stop_reason: ${message.stop_reason ?? "unknown"}) before returning a usable response.`,
    };
  }

  const text = (message.content ?? [])
    .filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("");

  if (text.length === 0) {
    return { ok: false, error: "The model returned no text content." };
  }

  return {
    ok: true,
    text,
    usage: {
      inputTokens: message.usage?.input_tokens ?? 0,
      outputTokens: message.usage?.output_tokens ?? 0,
    },
  };
}
```

- [ ] **Step 5: Run the tests and make sure they pass**

Run: `npx vitest run lib/anthropic/categorise-groups.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 6: Prove the cache test is not vacuous**

Temporarily delete the `cache_control` line from the first block, re-run, and confirm the cacheable-prefix test FAILS. Restore it.

- [ ] **Step 7: Full gauntlet and commit**

```bash
npm test && npm run typecheck && npm run lint
git add config/expense-categorise.ts lib/anthropic/categorise-groups.ts lib/anthropic/categorise-groups.test.ts
git commit -m "feat(categorise): add the transport and its default-closed gate"
```

---

### Task 2: The table and the proposal store

**Files:**
- Create: `supabase/migrations/20260811090000_categorise_proposals.sql`
- Create: `lib/bank-statements/proposal-store.ts`
- Test: `lib/bank-statements/proposal-store.test.ts`

**Interfaces:**
- Consumes: `ExpenseCategoryId` from `@/config/expense-categories`; `ConfidenceBand` from `@/lib/expense-categorise/types`; `getServiceSupabase` from `@/lib/supabase/server`.
- Produces:
  - `interface ProposalRow { batchId: string; leadId: string | null; taxYear: string; merchantKey: string; outcome: "proposed" | "unplaceable" | "never_allowable"; category: ExpenseCategoryId | null; confidence: ConfidenceBand | null; reason: string | null; matched: string | null; model: string; usage: { inputTokens: number; outputTokens: number } | null }`
  - `interface ProposalRecord extends ProposalRow { proposedAt: string }`
  - `buildProposalInsert(row: ProposalRow): Record<string, unknown>`
  - `recordProposals(rows: readonly ProposalRow[]): Promise<boolean>`
  - `getProposalsForBatch(batchId: string): Promise<ProposalRecord[] | null>`

- [ ] **Step 1: Write the migration**

Create `supabase/migrations/20260811090000_categorise_proposals.sql`:

```sql
-- Categorise proposals — the output of the AI categorise transport.
--
-- ONE ROW PER MERCHANT GROUP, not per batch. The classification unit is the
-- merchant group (see lib/expense-categorise/merchant.ts), the customer confirms
-- one group at a time, and a partial batch is a real state: most merchants place
-- and a handful come back unknown. A batch-level row would collapse that into one
-- opaque blob and force a full re-transmission to fix one merchant.
--
-- `unplaceable` AND `never_allowable` ARE STORED, not discarded. Both are
-- findings. An unplaceable merchant becomes a question the customer answers, and a
-- deny-list match is the record of WHY spend was refused — which the backup pack
-- has to be able to show for an HMRC enquiry.
--
-- NO AMOUNT IS STORED HERE. The amounts live in parsed_statements alongside the
-- transactions they came from; duplicating them would double the retention surface
-- of the most sensitive field for no new answer. `merchant_key` is transcribed
-- narrative, which is why this table carries the same revokes as its siblings.
--
-- THE RAW MODEL TEXT IS NOT STORED, matching parsed_statements: the validated
-- structure plus the outcome answers every question it would.
--
-- Same posture as every other table here: RLS on with NO policies and the
-- PostgREST grants revoked, so the service-role client on the server is the only
-- reader. Append-only, like admin_audit_log and parsed_statements — a re-run
-- writes NEW rows, so the history of what was sent and what came back stays
-- intact.
--
-- No FK on lead_id, following admin_audit_log: history should not be nullable
-- from under us by a delete elsewhere.

create table if not exists public.categorise_proposals (
  id uuid primary key default gen_random_uuid(),

  -- The bank_statement_uploads batch these groups were derived from.
  batch_id uuid not null,

  -- Denormalised for querying by lead without a join. No FK, deliberately.
  lead_id uuid,

  -- Which tax year this proposal belongs to, e.g. '2025/26'. NOT NULL: a subbie
  -- can claim four years back and the UI never displays the year, so a proposal
  -- stamped with a guessed year is an invisible misattribution. The route refuses
  -- when the lead has no tax year rather than defaulting.
  tax_year text not null,

  -- The normalised merchant key (lib/expense-categorise/merchant.ts). Transcribed
  -- customer narrative — never copy this into admin_audit_log.metadata.
  merchant_key text not null,

  -- Which ProposalOutcome kind came back. No CHECK constraint: a vocabulary drift
  -- here would take the categorise route down, and the TS union in
  -- lib/expense-categorise/types.ts is the source of truth. Same reasoning as
  -- parsed_statements.recon_code.
  outcome text not null,

  -- The proposed ExpenseCategoryId. Null for unplaceable and never_allowable.
  category text,

  -- high | medium | low. Null unless outcome = 'proposed'.
  confidence text,

  -- The model's one customer-safe sentence. Null for never_allowable, which
  -- carries `matched` instead.
  reason text,

  -- The NEVER_ALLOWABLE entry that matched. Null unless outcome =
  -- 'never_allowable'. Regulated content, so the specific entry is the record of
  -- which rule fired.
  matched text,

  -- Which model produced it, so a later behaviour change is attributable.
  model text not null,

  -- { inputTokens, outputTokens } — cost attribution, no PII.
  usage jsonb,

  proposed_at timestamptz not null default now()
);

create index if not exists categorise_proposals_batch_id_idx
  on public.categorise_proposals (batch_id);

create index if not exists categorise_proposals_lead_id_idx
  on public.categorise_proposals (lead_id);

alter table public.categorise_proposals enable row level security;

-- No anon Supabase client exists in this codebase, so these grants are pure
-- surplus attack surface. Same hardening as parsed_statements.
revoke all on public.categorise_proposals from anon, authenticated;

-- Append-only. The service role bypasses RLS, so without this trigger the record
-- of what was sent to a third-party processor could be rewritten after the fact.
-- No SECURITY DEFINER: the function touches no table and needs no elevated
-- privilege to raise, matching tg_parsed_statements_append_only.
create or replace function public.tg_categorise_proposals_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'categorise_proposals is append-only (attempted %)', tg_op;
end;
$$;

drop trigger if exists categorise_proposals_append_only on public.categorise_proposals;
create trigger categorise_proposals_append_only
  before update or delete on public.categorise_proposals
  for each statement execute function public.tg_categorise_proposals_append_only();

revoke all on function public.tg_categorise_proposals_append_only() from anon, authenticated;

comment on table public.categorise_proposals is
  'One row per merchant group per categorise attempt. Append-only. See .claude/rules/document-intake.md.';
```

- [ ] **Step 2: Write the failing test**

Create `lib/bank-statements/proposal-store.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { buildProposalInsert, type ProposalRow } from "./proposal-store";

const base: ProposalRow = {
  batchId: "b1",
  leadId: "l1",
  taxYear: "2025/26",
  merchantKey: "screwfix",
  outcome: "proposed",
  category: "tools_and_equipment",
  confidence: "high",
  reason: "Trade tool merchant.",
  matched: null,
  model: "claude-opus-5",
  usage: { inputTokens: 10, outputTokens: 20 },
};

describe("buildProposalInsert", () => {
  it("maps every domain field to its snake_case column", () => {
    expect(buildProposalInsert(base)).toEqual({
      batch_id: "b1",
      lead_id: "l1",
      tax_year: "2025/26",
      merchant_key: "screwfix",
      outcome: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Trade tool merchant.",
      matched: null,
      model: "claude-opus-5",
      usage: { inputTokens: 10, outputTokens: 20 },
    });
  });

  it("writes NO amount column — amounts stay in parsed_statements", () => {
    // Duplicating amounts here would double the retention surface of the most
    // sensitive field for no new answer.
    const keys = Object.keys(buildProposalInsert(base));
    expect(keys).not.toContain("total_pence");
    expect(keys).not.toContain("amount");
    expect(JSON.stringify(buildProposalInsert(base))).not.toContain("4599");
  });

  it("carries the deny-list entry and no category for never_allowable", () => {
    const insert = buildProposalInsert({
      ...base,
      outcome: "never_allowable",
      category: null,
      confidence: null,
      reason: null,
      matched: "parking fine",
    });
    expect(insert.matched).toBe("parking fine");
    expect(insert.category).toBeNull();
  });
});
```

- [ ] **Step 3: Run it to make sure it fails**

Run: `npx vitest run lib/bank-statements/proposal-store.test.ts`
Expected: FAIL — `Cannot find module './proposal-store'`.

- [ ] **Step 4: Write the store**

Create `lib/bank-statements/proposal-store.ts`:

```ts
/**
 * Persistence for categorise proposals: append (recordProposals) and read back
 * (getProposalsForBatch).
 *
 * Server-side only (service-role client). One row per MERCHANT GROUP — see the
 * migration header for why a batch-level row would be the wrong shape.
 *
 * The row-building half is split out as a pure function so the column mapping is
 * unit-testable without a database, in particular the assertion that no amount
 * and no raw model response ever reaches a column.
 *
 * WHY THIS LIVES IN lib/bank-statements/ AND NOT lib/expense-categorise/. The
 * categorise library is PURE — no network, no secrets, no server-only — and this
 * module imports the service-role Supabase client, so putting it there would break
 * that guarantee for every consumer and every test that relies on it. The parse
 * step already set the precedent: lib/statement-parse/ is pure and its storage
 * lives here as parsed-store.ts. A reader looking for "where do categorise rows
 * get written" therefore finds it next to the parse equivalent rather than in a
 * library documented as sending nothing.
 */

import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { ConfidenceBand } from "@/lib/expense-categorise/types";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface ProposalRow {
  batchId: string;
  leadId: string | null;
  /** e.g. "2025/26". Never defaulted — see the migration header. */
  taxYear: string;
  /** Normalised merchant key. Transcribed narrative: never goes in an audit row. */
  merchantKey: string;
  outcome: "proposed" | "unplaceable" | "never_allowable";
  /** Null unless `outcome` is "proposed". */
  category: ExpenseCategoryId | null;
  /** Null unless `outcome` is "proposed". */
  confidence: ConfidenceBand | null;
  /** The model's customer-safe sentence. Null for never_allowable. */
  reason: string | null;
  /** The deny-list entry that matched. Null unless never_allowable. */
  matched: string | null;
  model: string;
  usage: { inputTokens: number; outputTokens: number } | null;
}

/** Map the domain shape to the table's columns. Pure, so the mapping is testable. */
export function buildProposalInsert(
  row: ProposalRow,
): Record<string, unknown> {
  return {
    batch_id: row.batchId,
    lead_id: row.leadId,
    tax_year: row.taxYear,
    merchant_key: row.merchantKey,
    outcome: row.outcome,
    category: row.category,
    confidence: row.confidence,
    reason: row.reason,
    matched: row.matched,
    model: row.model,
    usage: row.usage,
  };
}

/**
 * Append every proposal row for one batch, in a single insert.
 *
 * Never throws: a persistence failure must not turn a completed categorise into
 * a 500, because the narratives have already been transmitted by that point and
 * the caller needs to report that truthfully. Mirrors recordParsedStatement.
 *
 * ONE insert for the whole batch rather than a loop: a partial write would leave
 * some merchants proposed and others silently absent, and the summariser would
 * then read the missing ones as never attempted.
 */
export async function recordProposals(
  rows: readonly ProposalRow[],
): Promise<boolean> {
  if (rows.length === 0) return true;
  try {
    const svc = getServiceSupabase();
    if (!svc) {
      console.error("[categorise] Supabase not configured; results not recorded");
      return false;
    }

    const { error } = await svc
      .from("categorise_proposals")
      .insert(rows.map(buildProposalInsert));

    if (error) {
      // Message only — never the rows, which hold transcribed narrative.
      console.error(
        "[categorise] categorise_proposals insert failed",
        error.message,
      );
      return false;
    }
    return true;
  } catch (err) {
    console.error(
      "[categorise] unexpected failure",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

/** One row read back, plus when it was written. */
export interface ProposalRecord extends ProposalRow {
  /** Needed to pick the LATEST row per merchant when a re-run has appended. */
  proposedAt: string;
}

/**
 * Read every categorise_proposals row for a batch, oldest first.
 *
 * The table is append-only, so more than one row can share a `merchantKey`. This
 * function deliberately does NOT dedupe — that decision belongs to
 * `summariseProposals`, which also holds the rule about what "latest" means.
 *
 * ⚠️ The rows this returns are PLAIN JSON: nothing here is a branded `Proposal`.
 * The brand cannot survive a round trip through the database, so a caller must
 * re-brand through `asProposal` — which `summariseProposals` is the one place to do.
 *
 * Returns `null` when the read itself could not be performed — NEVER an empty
 * array. The distinction is load-bearing for exactly the reason
 * getParsedStatementsForBatch documents: collapsing a transient read failure into
 * the empty array a fresh batch returns would drive a re-transmission of data
 * that was already stored successfully.
 */
export async function getProposalsForBatch(
  batchId: string,
): Promise<ProposalRecord[] | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) {
      console.error(
        "[categorise] Supabase not configured; cannot read proposals",
      );
      return null;
    }

    const { data, error } = await svc
      .from("categorise_proposals")
      .select(
        "batch_id, lead_id, tax_year, merchant_key, outcome, category, confidence, reason, matched, model, usage, proposed_at",
      )
      .eq("batch_id", batchId)
      .order("proposed_at", { ascending: true });

    if (error) {
      console.error(
        "[categorise] categorise_proposals read failed",
        error.message,
      );
      return null;
    }

    return (data ?? []).map((row) => ({
      batchId: row.batch_id,
      leadId: row.lead_id,
      taxYear: row.tax_year,
      merchantKey: row.merchant_key,
      outcome: row.outcome as ProposalRow["outcome"],
      category: row.category as ExpenseCategoryId | null,
      confidence: row.confidence as ConfidenceBand | null,
      reason: row.reason,
      matched: row.matched,
      model: row.model,
      usage: row.usage as { inputTokens: number; outputTokens: number } | null,
      proposedAt: row.proposed_at,
    }));
  } catch (err) {
    console.error(
      "[categorise] unexpected failure reading categorise_proposals",
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}
```

- [ ] **Step 5: Run the tests and make sure they pass**

Run: `npx vitest run lib/bank-statements/proposal-store.test.ts`
Expected: PASS, 3 tests.

- [ ] **Step 6: Confirm the migration-uniqueness test still passes**

Run: `npx vitest run test/migrations.test.ts`
Expected: PASS. If it fails on a duplicate prefix, rename **this** (unapplied) file to a free version — never one already recorded in a project.

- [ ] **Step 7: Full gauntlet and commit**

```bash
npm test && npm run typecheck && npm run lint
git add supabase/migrations/20260811090000_categorise_proposals.sql lib/bank-statements/proposal-store.ts lib/bank-statements/proposal-store.test.ts
git commit -m "feat(categorise): add the append-only categorise_proposals table and its store"
```

---

### Task 3: The shared proposal summariser

This is the load-bearing task. Everything else is plumbing; this file decides whether a customer's data gets sent again.

**Files:**
- Create: `lib/bank-statements/proposal-status.ts`
- Test: `lib/bank-statements/proposal-status.test.ts`

**Interfaces:**
- Consumes: `ProposalRecord` from `./proposal-store`; `MerchantGroup`, `Proposal`, `asProposal` from `./types`.
- Produces:
  - `interface BatchProposalSummary { proposals: readonly Proposal[]; missingMerchantKeys: readonly string[]; attempted: boolean }`
  - `summariseProposals(groups: readonly MerchantGroup[], rows: readonly ProposalRecord[]): BatchProposalSummary`

- [ ] **Step 1: Write the failing test**

Create `lib/bank-statements/proposal-status.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { ProposalRecord } from "./proposal-store";
import { summariseProposals } from "./proposal-status";
import type { MerchantGroup } from "./types";

function group(merchantKey: string, totalPence = 10_000): MerchantGroup {
  return {
    merchantKey,
    exampleDescription: merchantKey.toUpperCase(),
    lines: [
      { date: "2025-06-02", description: merchantKey.toUpperCase(), moneyOutPence: totalPence },
    ],
    totalPence,
  };
}

function row(
  merchantKey: string,
  overrides: Partial<ProposalRecord> = {},
): ProposalRecord {
  return {
    batchId: "b1",
    leadId: "l1",
    taxYear: "2025/26",
    merchantKey,
    outcome: "proposed",
    category: "tools_and_equipment",
    confidence: "high",
    reason: "Trade tool merchant.",
    matched: null,
    model: "claude-opus-5",
    usage: null,
    proposedAt: "2026-08-11T09:00:00.000Z",
    ...overrides,
  };
}

describe("summariseProposals", () => {
  it("rebuilds a branded Proposal from a stored row, joined to its live group", () => {
    // The group (and its AMOUNTS) come from the live parse, never from this
    // table — the table stores no amount at all.
    const summary = summariseProposals([group("screwfix", 4_599)], [row("screwfix")]);
    expect(summary.proposals).toHaveLength(1);
    expect(summary.proposals[0].group.totalPence).toBe(4_599);
    expect(summary.proposals[0].outcome).toEqual({
      kind: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Trade tool merchant.",
    });
  });

  it("keeps the LATEST row per merchant when a re-run appended a second", () => {
    const summary = summariseProposals(
      [group("screwfix")],
      [
        row("screwfix", { category: "materials", proposedAt: "2026-08-11T09:00:00.000Z" }),
        row("screwfix", {
          category: "tools_and_equipment",
          proposedAt: "2026-08-11T10:00:00.000Z",
        }),
      ],
    );
    expect(summary.proposals).toHaveLength(1);
    const outcome = summary.proposals[0].outcome;
    expect(outcome.kind === "proposed" && outcome.category).toBe(
      "tools_and_equipment",
    );
  });

  it("reports a merchant with NO row as missing rather than dropping it", () => {
    // A dropped merchant is spend that is neither proposed nor excluded — it
    // silently vanishes from the tax year, which is the invisible under-claim
    // this whole summariser exists to prevent.
    const summary = summariseProposals(
      [group("screwfix"), group("vodafone")],
      [row("screwfix")],
    );
    expect(summary.proposals).toHaveLength(1);
    expect(summary.missingMerchantKeys).toEqual(["vodafone"]);
  });

  it("ignores a stored row whose merchant is no longer in the batch", () => {
    // A re-parse can change how narratives normalise, orphaning an old row. The
    // live groups are authoritative; an orphan must not invent a group.
    const summary = summariseProposals([group("screwfix")], [
      row("screwfix"),
      row("merchant that no longer normalises this way"),
    ]);
    expect(summary.proposals).toHaveLength(1);
    expect(summary.missingMerchantKeys).toEqual([]);
  });

  it("rebuilds unplaceable and never_allowable, not just proposed", () => {
    const summary = summariseProposals(
      [group("mystery"), group("parking fine council")],
      [
        row("mystery", {
          outcome: "unplaceable",
          category: null,
          confidence: null,
          reason: "Could not tell what this is.",
        }),
        row("parking fine council", {
          outcome: "never_allowable",
          category: null,
          confidence: null,
          reason: null,
          matched: "parking fine",
        }),
      ],
    );
    const kinds = summary.proposals.map((p) => p.outcome.kind).sort();
    expect(kinds).toEqual(["never_allowable", "unplaceable"]);
  });

  it("drops a row whose stored fields cannot form a valid outcome", () => {
    // Fail closed rather than minting a Proposal with a null category: a
    // `proposed` outcome without a category would reach buildQuestions and ask
    // the customer to confirm nothing.
    const summary = summariseProposals([group("screwfix")], [
      row("screwfix", { category: null }),
    ]);
    expect(summary.proposals).toEqual([]);
    expect(summary.missingMerchantKeys).toEqual(["screwfix"]);
  });

  it("distinguishes 'never attempted' from 'attempted, all missing'", () => {
    // The route's re-send guard needs this: no rows at all is a first run, but
    // rows that all failed to rebuild must not read as a fresh batch.
    expect(summariseProposals([group("a")], []).attempted).toBe(false);
    expect(
      summariseProposals([group("a")], [row("a", { category: null })]).attempted,
    ).toBe(true);
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npx vitest run lib/bank-statements/proposal-status.test.ts`
Expected: FAIL — `Cannot find module './proposal-status'`.

- [ ] **Step 3: Write the summariser**

Create `lib/bank-statements/proposal-status.ts`:

```ts
/**
 * The single definition of "what proposals does this batch have", derived from the
 * append-only `categorise_proposals` rows.
 *
 * PURE: no database, no network. Three callers share it — the categorise route's
 * re-send guard, the customer questions page, and the admin lead detail — so they
 * agree by construction rather than by three matching comments. A second surface
 * with its own copy of these rules would drift, and the thing it would drift about
 * is whether to re-send a customer's transaction narratives to a third-party
 * processor.
 *
 * ⚠️ THE `Proposal` BRAND IS RE-MINTED HERE, and this is the only place that does
 * it. The brand cannot survive a round trip through the database, so a stored row
 * is plain JSON — `asProposal` is what turns it back into something the
 * live-questions flow will accept. Two consequences:
 *
 *  1. THE GROUP COMES FROM THE LIVE PARSE, NEVER FROM THE TABLE. The table stores
 *     no amount at all (see the migration header), so `groups` — regrouped from
 *     the reconciled statements — is the only source of the lines and totals a
 *     customer is shown. Joining on `merchantKey` is what makes that safe.
 *  2. A ROW THAT CANNOT FORM A VALID OUTCOME IS DROPPED, not coerced. A stored
 *     `proposed` row with a null category would otherwise mint a Proposal that
 *     asks the customer to confirm nothing.
 *
 * A merchant with no usable row is reported in `missingMerchantKeys` rather than
 * omitted silently: spend that is neither proposed nor excluded vanishes from the
 * tax year, and nothing on screen looks wrong.
 */

import type { ProposalRecord } from "./proposal-store";
import { asProposal, type MerchantGroup, type Proposal } from "./types";

export interface BatchProposalSummary {
  /** Re-branded proposals, one per merchant that has a usable row. */
  proposals: readonly Proposal[];
  /** Merchants in the live batch with no usable row — never silently dropped. */
  missingMerchantKeys: readonly string[];
  /**
   * Whether ANY row exists for this batch. Distinct from `proposals.length > 0`:
   * the route's re-send guard must not read a batch whose rows all failed to
   * rebuild as a never-attempted one.
   */
  attempted: boolean;
}

/** Rebuild a stored row's outcome, or null when its fields cannot form one. */
function outcomeFor(row: ProposalRecord): Proposal["outcome"] | null {
  if (row.outcome === "proposed") {
    // A proposed outcome needs all three, so a partial row is unusable rather
    // than coerced into a question with nothing in it.
    if (!row.category || !row.confidence || row.reason === null) return null;
    return {
      kind: "proposed",
      category: row.category,
      confidence: row.confidence,
      reason: row.reason,
    };
  }
  if (row.outcome === "unplaceable") {
    if (row.reason === null) return null;
    return { kind: "unplaceable", reason: row.reason };
  }
  if (row.outcome === "never_allowable") {
    if (row.matched === null) return null;
    return { kind: "never_allowable", matched: row.matched };
  }
  // An outcome kind this build does not know. Fail closed: the vocabulary has no
  // CHECK constraint precisely so a drift cannot take the route down, which means
  // a reader must tolerate an unknown value without inventing a claim from it.
  return null;
}

/**
 * Summarise a batch's proposals against the merchant groups the live parse
 * produced.
 *
 * `groups` is authoritative. A stored row for a merchant that is no longer in the
 * batch is IGNORED — a re-parse can change how a narrative normalises, and an
 * orphaned row must not conjure a group (with no amounts) out of nothing.
 */
export function summariseProposals(
  groups: readonly MerchantGroup[],
  rows: readonly ProposalRecord[],
): BatchProposalSummary {
  // Rows arrive oldest-first (getProposalsForBatch), so the last `.set()` wins.
  const latest = new Map<string, ProposalRecord>();
  for (const row of rows) latest.set(row.merchantKey, row);

  const proposals: Proposal[] = [];
  const missingMerchantKeys: string[] = [];

  for (const group of groups) {
    const row = latest.get(group.merchantKey);
    const outcome = row ? outcomeFor(row) : null;
    if (!outcome) {
      missingMerchantKeys.push(group.merchantKey);
      continue;
    }
    proposals.push(asProposal({ group, outcome }));
  }

  return { proposals, missingMerchantKeys, attempted: rows.length > 0 };
}
```

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `npx vitest run lib/bank-statements/proposal-status.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Mutation-check the two rules that matter**

Both must fail when broken, or the tests are decorative:

1. Change `latest.set` to skip when the key already exists (i.e. keep the FIRST row). Re-run — "keeps the LATEST row per merchant" must FAIL. Restore.
2. Make `outcomeFor` return `{ kind: "proposed", category: row.category as ExpenseCategoryId, confidence: "low", reason: "" }` when fields are missing. Re-run — "drops a row whose stored fields cannot form a valid outcome" must FAIL. Restore.

- [ ] **Step 6: Full gauntlet and commit**

```bash
npm test && npm run typecheck && npm run lint
git add lib/bank-statements/proposal-status.ts lib/bank-statements/proposal-status.test.ts
git commit -m "feat(categorise): add the shared proposal summariser that re-mints the brand"
```

---

### Task 4: The categorise route

**Files:**
- Create: `app/api/admin/bank-statements/[batchId]/categorise/route.ts`
- Test: `app/api/admin/bank-statements/[batchId]/categorise/route.test.ts`
- Create: `supabase/migrations/20260811090100_audit_categorise_proposed_vocabulary.sql`
- Modify: `lib/admin/audit.ts` — add `"categorise_proposed"` to the `AuditAction` union, after `"statements_parsed"`.

**Interfaces:**
- Consumes: everything from Tasks 1–3; `requireAdminApi` from `@/lib/admin/api-guard`; `logAdminAction` from `@/lib/admin/audit`; `getParsedStatementsForBatch` from `@/lib/bank-statements/parsed-store`; `summariseParsedFiles` from `@/lib/bank-statements/parsed-status`; `getBankStatementStore` from `@/lib/bank-statements/store`; `groupMoneyOut` from `@/lib/expense-categorise/merchant`; `categoriseGroups` from `@/lib/expense-categorise/categorise`; `getLeadStore` from `@/lib/leads/store`; `readEnv` from `@/lib/env`; `EXPENSE_TAXONOMY_SIGNED_OFF` from `@/config/expense-categories`.
- Produces: `interface CategoriseReport { batchId: string; merchants: number; proposed: number; unplaceable: number; neverAllowable: number; stored: boolean }`

**Order of operations, and why each step sits where it does:**

1. `requireAdminApi()` — flag 404, non-admin 403.
2. `EXPENSE_CATEGORISE_ENABLED` → 404. **And `EXPENSE_TAXONOMY_SIGNED_OFF` → 404**, matching the questions page: every proposal is expressed in Aaron's categories, so proposing against an unsigned taxonomy would generate regulated assertions we cannot stand behind.
3. Body validation. `force` is a **strict boolean**.
4. `ANTHROPIC_API_KEY` → 503 `not_configured`.
5. Batch exists → 404.
6. **Lead's tax year present → else 409 `lead_missing_tax_year`.** Never defaulted.
7. **Every file reconciled → else 409 `batch_incomplete`.** A read failure is 503 `read_failed`, distinct from "no rows yet".
8. `groupMoneyOut` → groups. Zero groups → 409 `no_money_out`.
9. **Already attempted and not `force` → 409 `already_categorised`**, with a best-effort `denied` audit row.
10. **Audit, fail closed** → 503 `audit_unavailable` if the row could not be written. Then transmit.
11. Validate with `categoriseGroups`; on failure write a `failed` audit row and return 502.
12. Persist via `recordProposals`; report `stored`.

- [ ] **Step 1: Add the audit vocabulary**

In `lib/admin/audit.ts`, add to the `AuditAction` union immediately after `"statements_parsed"`:

```ts
  /**
   * The moment a customer's transaction NARRATIVES leave this system for a
   * third-party model to classify. A separate action from statements_parsed
   * because it is a separate disclosure with its own gate — enabling one must
   * never imply the other.
   */
  | "categorise_proposed";
```

Create `supabase/migrations/20260811090100_audit_categorise_proposed_vocabulary.sql`:

```sql
-- Audit vocabulary: 'categorise_proposed' joins the AuditAction union in
-- lib/admin/audit.ts. Recorded because it is the moment a customer's transaction
-- narratives leave this system for a third-party processor — a separate
-- disclosure from 'statements_parsed', behind its own gate.
--
-- COMMENT ONLY. admin_audit_log deliberately has NO CHECK on `action`: a
-- vocabulary drift would take fail-closed file access down, so the TS union plus
-- this comment are the source of truth. Adding a constraint here would reverse
-- that decision.

comment on column public.admin_audit_log.action is
  'What happened: file_opened | message_sent | admin_invited | admin_role_changed | profile_updated | lead_status_changed | lead_owner_changed | lead_note_added | table_exported | signed_in | signed_out | login_link_generated | upload_link_generated | statements_parsed | categorise_proposed. No CHECK constraint on purpose — see lib/admin/audit.ts.';
```

- [ ] **Step 2: Write the failing test**

Create `app/api/admin/bank-statements/[batchId]/categorise/route.test.ts`. Mirror the structure of the sibling `parse/route.test.ts` for the mocking setup, and assert exactly these behaviours:

```ts
import { describe, expect, it, vi } from "vitest";

/**
 * Every test drives the route through vi.doMock + a dynamic import, so each one
 * chooses its own gate state and store behaviour. Mirrors parse/route.test.ts.
 */
async function load(overrides: {
  enabled?: boolean;
  taxonomySignedOff?: boolean;
  admin?: boolean;
  taxYear?: string | null;
  allReconciled?: boolean;
  readFails?: boolean;
  auditOk?: boolean;
  alreadyAttempted?: boolean;
}) {
  vi.resetModules();
  // ...doMock @/config/expense-categorise, @/config/expense-categories,
  // @/lib/admin/api-guard, @/lib/admin/audit, @/lib/bank-statements/store,
  // @/lib/bank-statements/parsed-store, @/lib/bank-statements/parsed-status,
  // @/lib/leads/store, @/lib/bank-statements/proposal-store,
  // @/lib/anthropic/categorise-groups, and @/lib/env per `overrides`.
  return await import("./route");
}

describe("POST /api/admin/bank-statements/[batchId]/categorise", () => {
  it("404s while EXPENSE_CATEGORISE_ENABLED is false, before reading anything", async () => {
    // The gate is the thing that makes "no bank data is transmitted" true
    // regardless of how the route is reached.
  });

  it("404s while EXPENSE_TAXONOMY_SIGNED_OFF is false", async () => {
    // Proposing against an unsigned taxonomy generates regulated assertions we
    // cannot stand behind. Same rule as app/dashboard/questions/page.tsx.
  });

  it("403s a non-admin session", async () => {});

  it("409s lead_missing_tax_year rather than defaulting to the current year", async () => {
    // A subbie can claim four years back and the UI never shows the year, so a
    // guessed year is an invisible misattribution. NEVER add a fallback.
  });

  it("409s batch_incomplete when any file is unreconciled or unparsed", async () => {
    // Grouping money-out is only meaningful over the whole year: a partial set
    // produces a box 20 total quietly missing months, reconciling against
    // nothing that would reveal it.
  });

  it("503s read_failed when the parsed_statements read itself fails", async () => {
    // Distinct from "no rows yet". Collapsing them would let a transient blip
    // authorise re-transmitting data that was already stored.
  });

  it("409s already_categorised without force, and writes a denied audit row", async () => {});

  it("400s when force is not a strict boolean", async () => {
    // A truthy string silently meaning "yes" turns a typo into a fresh
    // disclosure. The FilingTradingPeriod precedent.
  });

  it("does NOT transmit when the audit row cannot be written (503)", async () => {
    // Fail closed: the transmission IS the disclosure and cannot be recalled.
    // Assert the transport spy was never called.
  });

  it("audits BEFORE transmitting", async () => {
    // Assert call ordering, not just that both happened.
  });

  it("puts NO merchant key, narrative or amount in the audit metadata", async () => {
    // merchant_key is transcribed customer narrative. Assert the metadata object
    // contains only the group count and the model.
  });

  it("stores one row per merchant and reports the counts", async () => {});
});
```

- [ ] **Step 3: Run it to make sure it fails**

Run: `npx vitest run "app/api/admin/bank-statements/[batchId]/categorise/route.test.ts"`
Expected: FAIL — `Cannot find module './route'`.

- [ ] **Step 4: Write the route**

Create `app/api/admin/bank-statements/[batchId]/categorise/route.ts`. Header comment must state the four decisions a reader would otherwise reverse: why one request per **batch** (not per file, unlike parse), why it refuses a partial batch, why it audits before transmitting, and why a missing tax year is a refusal rather than a default. Body follows the twelve-step order above exactly.

Key fragments the implementer must get right:

```ts
// One request per BATCH, the opposite of the parse route — and for the same
// underlying reason. Parse splits per file because twelve sequential Opus calls
// cannot finish inside Cloudflare's ~100s origin timeout. Categorise is ONE call
// over the merged group list for the whole year, so it both fits comfortably and
// is the only granularity at which grouping is correct: a merchant's spend is
// spread across statements, so grouping per file would split one merchant into
// twelve unrelated questions.
```

```ts
// EVERY file must be reconciled. summariseParsedFiles is the shared rule, and it
// RE-DERIVES reconciliation rather than trusting the stored `outcome` column.
const rows = await getParsedStatementsForBatch(batchId);
if (rows === null) {
  return NextResponse.json({ error: "read_failed" }, { status: 503 });
}
const statuses = summariseParsedFiles(
  batch.files.map((f) => f.path ?? null),
  rows,
);
const reconciled = statuses.flatMap((s) =>
  s.kind === "reconciled" ? [s.statement] : [],
);
if (reconciled.length !== batch.files.length) {
  return NextResponse.json(
    { error: "batch_incomplete", reconciled: reconciled.length, files: batch.files.length },
    { status: 409 },
  );
}
```

```ts
// Metadata: the group count and the model. NEVER a merchantKey (transcribed
// customer narrative), never a narrative, never an amount.
const recorded = await logAdminAction({
  action: "categorise_proposed",
  actor: profile,
  subjectType: "lead",
  subjectId: batch.leadId ?? batchId,
  leadId: batch.leadId,
  metadata: { merchants: groups.length, model: CATEGORISE_MODEL },
});
if (!recorded) {
  console.error(
    "[audit] categorise withheld — audit row could not be written",
    { actor: profile.email, batchId },
  );
  return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
}
```

Mapping validated proposals to rows — note each outcome kind fills a different column set:

```ts
const rowsToStore: ProposalRow[] = proposals.map((proposal) => {
  const { group, outcome } = proposal;
  const common = {
    batchId,
    leadId: batch.leadId,
    taxYear,
    merchantKey: group.merchantKey,
    model: CATEGORISE_MODEL,
    usage: sent.usage,
  };
  if (outcome.kind === "proposed") {
    return {
      ...common,
      outcome: "proposed" as const,
      category: outcome.category,
      confidence: outcome.confidence,
      reason: outcome.reason,
      matched: null,
    };
  }
  if (outcome.kind === "unplaceable") {
    return {
      ...common,
      outcome: "unplaceable" as const,
      category: null,
      confidence: null,
      reason: outcome.reason,
      matched: null,
    };
  }
  return {
    ...common,
    outcome: "never_allowable" as const,
    category: null,
    confidence: null,
    reason: null,
    matched: outcome.matched,
  };
});
```

- [ ] **Step 5: Run the tests and make sure they pass**

Run: `npx vitest run "app/api/admin/bank-statements/[batchId]/categorise/route.test.ts"`
Expected: PASS, 12 tests.

- [ ] **Step 6: Mutation-check the fail-closed audit**

Change the `if (!recorded)` branch to fall through instead of returning 503. Re-run — "does NOT transmit when the audit row cannot be written" must FAIL. Restore.

- [ ] **Step 7: Full gauntlet plus the Worker bundle, then commit**

The route is new server code, so the Cloudflare bundle must be validated too.

**Use `npx opennextjs-cloudflare build`, NOT `npm run preview`.** That script is
`opennextjs-cloudflare build && opennextjs-cloudflare preview`, and its second half boots a dev
server that never exits — so as a pass/fail gate it hangs forever waiting for a completion event
that cannot arrive. The `build` half alone is what catches code the Workers runtime rejects
(Node-only APIs, unsupported middleware) after a green `next build`, which is the whole point of
running it here.

```bash
npm test && npm run typecheck && npm run lint && npm run build && npx opennextjs-cloudflare build
git add app/api/admin/bank-statements/\[batchId\]/categorise lib/admin/audit.ts supabase/migrations/20260811090100_audit_categorise_proposed_vocabulary.sql
git commit -m "feat(categorise): add the admin categorise route, fail-closed on audit"
```

---

### Task 5: Drive it from the admin UI

**Files:**
- Create: `components/admin/CategoriseButton.tsx`
- Modify: `app/admin/leads/[id]/page.tsx` — mount it in the Bank statements card, beside the existing parse control.

**Interfaces:**
- Consumes: `POST /api/admin/bank-statements/[batchId]/categorise` from Task 4.
- Produces: `CategoriseButton({ batchId, disabled, alreadyCategorised }: { batchId: string; disabled: boolean; alreadyCategorised: boolean })`

- [ ] **Step 1: Write the component**

A client component following the existing parse control's shape. Three requirements:

1. **Disabled unless every file in the batch is reconciled**, with the reason shown — the route refuses anyway, but a button that always 409s reads as broken software.
2. **`force` sits behind a confirm that names the cost** — "This re-sends every merchant on this batch to Anthropic. Do it only if the last run was wrong." The guard is in the route because the UI is one caller among several; the confirm is so a human is not surprised.
3. **Never render a merchant key or amount in an error toast.** Report counts and the route's `error` discriminant only.

- [ ] **Step 2: Mount it and check the disabled state by hand**

Run `npm run dev`, open a lead with a fully-parsed batch, and confirm: the button is enabled there, disabled with a reason on a partially-parsed batch, and that a second click offers the force confirm.

- [ ] **Step 3: Full gauntlet and commit**

```bash
npm test && npm run typecheck && npm run lint && npm run build
git add components/admin/CategoriseButton.tsx app/admin/leads/\[id\]/page.tsx
git commit -m "feat(admin): drive the categorise route from the lead detail"
```

---

### Task 6: Find a lead's batches

Phase 2 needs to get from a lead to its batches, and no such read exists — `BankStatementStore` has `getBatch(uploadId)` only.

**Files:**
- Modify: `lib/bank-statements/store.ts` — add to the interface and both implementations.
- Test: `lib/bank-statements/store.test.ts` — extend.

**Interfaces:**
- Produces: `listBatchIdsForLead(leadId: string): Promise<string[] | null>` on `BankStatementStore`. **Newest batch first.** Returns `null` on a read failure, never `[]` — the same distinction `getParsedStatementsForBatch` documents, so a caller can tell "no batches" from "could not look".

- [ ] **Step 1: Write the failing test**

```ts
it("lists a lead's batch ids, newest first", async () => {
  // Newest first because a re-upload supersedes an earlier attempt, and the
  // questions page shows the current picture, not the first one.
});

it("returns null when the read fails, never an empty array", async () => {
  // An empty array means "this lead has uploaded nothing", which is a state the
  // questions page renders differently from "we could not look".
});
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npx vitest run lib/bank-statements/store.test.ts`
Expected: FAIL — `listBatchIdsForLead is not a function`.

- [ ] **Step 3: Implement on both the memory and Supabase stores**

Supabase: `.from("bank_statement_uploads").select("id").eq("lead_id", leadId).order("uploaded_at", { ascending: false })`, returning `null` on error, wrapped in the same never-throws try/catch as its siblings.

**The column is `uploaded_at`, not `created_at`** — verified against [20260701130000_create_bank_statement_uploads.sql](../../../supabase/migrations/20260701130000_create_bank_statement_uploads.sql). PostgREST returns a 400 on an unknown order column, so the wrong name here is a read that always fails, which `listBatchIdsForLead` reports as `null` — and Task 7 then renders "we can't load your questions" forever, on a lead whose data is perfectly fine.

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `npx vitest run lib/bank-statements/store.test.ts`
Expected: PASS.

- [ ] **Step 5: Full gauntlet and commit**

```bash
npm test && npm run typecheck && npm run lint
git add lib/bank-statements/store.ts lib/bank-statements/store.test.ts
git commit -m "feat(bank-statements): add listBatchIdsForLead to the store"
```

---

### Task 7: Load proposals for a case

The join that Phase 3's plan will build on. Kept out of the page so it is testable without rendering.

**Files:**
- Create: `lib/live-questions/case-proposals.ts`
- Test: `lib/live-questions/case-proposals.test.ts`

**Interfaces:**
- Consumes: `listBatchIdsForLead` (Task 6), `getParsedStatementsForBatch`, `summariseParsedFiles`, `groupMoneyOut`, `getProposalsForBatch` (Task 2), `summariseProposals` (Task 3).
- Produces:
  - `type CaseProposals = { kind: "ready"; proposals: readonly Proposal[]; missingMerchantKeys: readonly string[] } | { kind: "none" } | { kind: "unavailable" }`
  - `loadCaseProposals(leadId: string): Promise<CaseProposals>`

- [ ] **Step 1: Write the failing test**

```ts
describe("loadCaseProposals", () => {
  it("returns the newest batch's proposals, regrouped from the live parse", async () => {});

  it("returns 'none' when the lead has no batch, or the batch has no proposals", async () => {
    // Both are honestly "nothing to ask about yet" — the page renders the same
    // empty state it renders today.
  });

  it("returns 'unavailable' — never 'none' — when a read fails", async () => {
    // Collapsing these would show a customer "nothing outstanding" during an
    // outage, which is a false statement about their return.
  });

  it("returns 'none' rather than partial proposals when the batch is unreconciled", async () => {
    // Same rule as the route: a partial set is a total quietly missing months.
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npx vitest run lib/live-questions/case-proposals.test.ts`
Expected: FAIL — `Cannot find module './case-proposals'`.

- [ ] **Step 3: Implement**

Newest batch only (`listBatchIdsForLead()[0]`). Re-derive reconciliation through `summariseParsedFiles`, regroup with `groupMoneyOut`, read rows with `getProposalsForBatch`, join with `summariseProposals`. Any `null` read ⇒ `{ kind: "unavailable" }`.

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `npx vitest run lib/live-questions/case-proposals.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Full gauntlet and commit**

```bash
npm test && npm run typecheck && npm run lint
git add lib/live-questions/case-proposals.ts lib/live-questions/case-proposals.test.ts
git commit -m "feat(live-questions): load a case's proposals from its newest batch"
```

---

### Task 8: Proposals reach the customer's questions, and the docs stop lying

**Files:**
- Modify: `app/dashboard/questions/page.tsx:76` — replace `buildQuestions([], answers, lock)`.
- Modify: `CLAUDE.md` — the categorise paragraph and the "Still not built" line.
- Modify: `.claude/rules/document-intake.md` — the same claims.

- [ ] **Step 1: Replace the empty array**

Delete the eleven-line comment at `app/dashboard/questions/page.tsx:66-75` — it becomes false with this change — and replace the call:

```ts
  // Categorise is now WIRED: proposals for this case's newest reconciled batch
  // become the per-merchant questions. `unavailable` is deliberately NOT folded
  // into `none`: telling a customer "nothing outstanding" during a read outage is
  // a false statement about their own return, so it renders as a retry instead.
  const loaded = await loadCaseProposals(selectedCase.leadId);
  if (loaded.kind === "unavailable") {
    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center p-6">
        <Card>
          <CardHeader>
            <CardTitle>We can&apos;t load your questions right now</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            <p>
              Something went wrong on our side. Please refresh in a minute — nothing
              you&apos;ve already answered has been lost.
            </p>
          </CardContent>
        </Card>
      </main>
    );
  }

  const proposals = loaded.kind === "ready" ? loaded.proposals : [];
  const questions = buildQuestions(proposals, answers, lock);
```

- [ ] **Step 2: Verify the whole chain by hand**

With `EXPENSE_CATEGORISE_ENABLED=true` and a fully-parsed batch on a lead **that has a tax year**: run the categorise route from the admin button, then open `/dashboard/questions?case=<leadId>` as that customer. Confirm real per-merchant questions appear, that expanding a group shows its payments, and that answering one advances.

- [ ] **Step 3: Update the docs**

PR #238 restructured this section into a **table**, so these are the exact targets — do not go looking for the old paragraph form.

**`CLAUDE.md`, the "Current state of the pipeline" table.** Two rows become false at Step 1:

- The **Categorisation** row currently reads `**UNWIRED.** Taxonomy signed off (…), but sign-off is not wiring: no transport, table, route or flag, and no *runtime* importer.` Every clause after "Taxonomy signed off" is now false. Rewrite the row to say it is **wired behind `EXPENSE_CATEGORISE_ENABLED`** ([config/expense-categorise.ts](../../../config/expense-categorise.ts)), unset (off) by default, naming the route (`POST /api/admin/bank-statements/[batchId]/categorise`) and the table (`categorise_proposals`, append-only). Keep the cash-basis sentence — it is still true.
- The **Live questions** row currently reads `But it is fed an empty Proposal[], so the only question a real customer is asked is the unconditional use_of_home_hours.` Both clauses are false at Step 1. Rewrite to say it is fed real proposals from the newest reconciled batch, and state the limit that IS still true: **a lead with no `tax_year` is refused, not defaulted**, so such a lead is asked nothing.

Leave the **Recompute / second check, export to Aaron | Not built.** row exactly as it is — that is the one status this plan does not change, and it is the claim that keeps a reader from thinking a figure now reaches a return.

**`.claude/rules/document-intake.md`.** Two places:

- The heading at line 90, `## Expense categorisation — built as a pure library, UNWIRED` — the last word is now wrong.
- The paragraph immediately under it, which says `**nothing imports it** — no transport, table, route or feature flag, so no narrative is sent anywhere and no category reaches a customer surface.` Replace with the wired description: the transport in `lib/anthropic/categorise-groups.ts`, the gate, the route, the append-only table, and the shared summariser — plus the two claims that survive unchanged: `Reconciled<T>` still makes an unreconciled statement a compile error, and `Proposal`-never-a-claim still holds because only live-questions mints `Confirmed`.

Add a short new subsection to that rule describing the wiring: the gate's default-closed posture, the audit-before-transmit fail-closed rule, the whole-batch requirement, and **the tax-year refusal** — that last one is the operational fact most likely to be mistaken for a bug by whoever next runs the route against a First-20 lead.

Do **not** touch the `NEVER_ALLOWABLE` / use-of-home blockquotes further down; they were corrected in #235 and are accurate.

- [ ] **Step 4: Full gauntlet and commit**

```bash
npm test && npm run typecheck && npm run lint && npm run build
git add app/dashboard/questions/page.tsx CLAUDE.md .claude/rules/document-intake.md
git commit -m "feat(live-questions): ask real per-merchant questions from categorise proposals"
```

- [ ] **Step 5: Open the PR**

Use `/commit-push-pr`, or by hand with a Conventional-Commit title:

```
feat(categorise): wire the categorise step end-to-end to the live-questions flow
```

The body must state plainly: default-closed behind `EXPENSE_CATEGORISE_ENABLED`, one new append-only table, **a lead with no tax year is refused rather than defaulted** (and that the gap is a separate decision), and that **recompute still does not exist**, so no figure derived from these proposals reaches a return yet.

---

## Self-Review

**Spec coverage.** Phase 1 §4.1 → Task 1. §4.2 → Task 1. §4.3 → Tasks 2 and 3. §4.4 → Task 4 (all twelve ordering rules). Phase 2 §5 → Tasks 6, 7, 8, including the `leads.tax_year` prerequisite, which is stated once at the top and enforced in Task 4 step 4. §3's non-goals are respected: nothing here submits, no bank feed, and no customer-facing figure. Phase 3 (§6) is deliberately out of scope with the reason given. §7's open questions for Aaron are unaffected by this plan — none of them gates it. §8's traps map to: the brand re-mint (Task 3), append-only latest-per-key (Task 3), never leak the verifier's rule (Task 1), audit metadata (Task 4), regulated figure with no gate (Task 4's taxonomy check).

**Placeholders.** Tasks 1–3, 6 and 7 carry complete test code and complete implementations. Tasks 4 and 5 give the full ordering, the exact error discriminants and status codes, and the fragments where a reader would otherwise guess wrong, with the test list enumerated behaviour-by-behaviour — the route body itself is assembled from named, existing functions whose signatures are all pinned in the Interfaces blocks. Task 8 gives the exact replacement code. No step says "add error handling" or "write tests for the above".

**Type consistency.** `ProposalRow` / `ProposalRecord` are defined in Task 2 and consumed unchanged in Tasks 3 and 4. `summariseProposals(groups, rows)` keeps that argument order at both call sites (Task 4's guard, Task 7's loader). `CATEGORISE_MODEL` is used in Tasks 1, 4. `listBatchIdsForLead` returns `string[] | null` in Task 6 and is consumed as such in Task 7. `CaseProposals`'s three variants are exhaustively handled in Task 8.

**One thing a reviewer should push on.** Task 4's route body is specified rather than written out in full, which is a deliberate departure from the no-placeholders rule for the one file that is mostly a sequence of guards over functions defined elsewhere. If the executing agent finds that insufficient, the honest fix is to write the route first and let its test list drive it, not to guess at an ordering — the twelve-step order and the fail-closed audit are the parts that must not drift.
