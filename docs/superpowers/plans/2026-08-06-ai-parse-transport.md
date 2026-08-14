# AI Parse Transport — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `lib/statement-parse/` reachable — an admin-triggered route that sends one bank-statement batch to Anthropic, validates and reconciles each file through the existing pure library, and stores the outcome.

**Architecture:** A thin transport in `lib/anthropic/` plus one admin route. The parse library is unchanged except for exporting a schema it already defines. Each file is one API request (a batch exceeds the 32 MB request cap), processed sequentially to bound Worker memory, with `reconcileBankBatch` chaining afterwards only when every file reconciled.

**Tech Stack:** Next.js 16 on Cloudflare Workers (OpenNext), `@anthropic-ai/sdk`, Supabase (service-role), Vitest, Biome, zod 4.

Design: [`docs/superpowers/specs/2026-08-06-ai-parse-transport-design.md`](../specs/2026-08-06-ai-parse-transport-design.md)

## Global Constraints

- **Model is `claude-opus-5`.** Exact string, no date suffix.
- **Never send `temperature`, `top_p` or `top_k`.** Removed on Opus 5; any of them returns 400. Asserted by a test on the request body.
- **Amounts cross the wire as JSON strings, never numbers.** A JSON number is IEEE-754 the instant it is parsed, which destroys the exact-integer-pence guarantee the zero-tolerance gate depends on.
- **Never tell the model the reconciliation rule.** `RECONCILIATION_LEAK_MARKERS` in `lib/statement-parse/protocol.ts` fails CI on any such phrase; the new JSON schema is a new surface subject to the same check.
- **Never log file contents, transcribed figures, or any part of a model response.** Extends the existing rule in `lib/bank-statements/store.ts`.
- **Every new table:** RLS enabled, no policies, `revoke all ... from anon, authenticated`, service-role only.
- **`npm test`, `npm run typecheck`, `npm run lint` must all pass before every commit.**
- **Only one branch may touch the shared `quibo-test` Supabase project at a time** — concurrent migrations are what make the `develop` Deploy fail at "Apply database migrations".
- Commands run from the repo root (or a worktree of it); binaries resolve from the parent repo's `node_modules`.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `config/ai-parse.ts` | **Create.** `AI_PARSE_ENABLED` gate, env-driven, default false. |
| `config/subprocessors.ts` | **Modify.** Anthropic `planned` → `active`. |
| `lib/env.ts` | **Modify.** Add `ANTHROPIC_API_KEY` to `AppEnv`. |
| `lib/anthropic/document-block.ts` | **Create.** Pure: bytes + MIME → a `document`/`image` content block, with the size ceiling. No network. |
| `lib/anthropic/parse-statement.ts` | **Create.** The transport: builds the request, streams, handles refusals, returns raw text. |
| `lib/statement-parse/bank-statement.ts` | **Modify.** Export the existing `bankResponseSchema` (one line). |
| `lib/statement-parse/response-schema.ts` | **Create.** Derives the structured-output JSON schema from that zod schema. |
| `lib/bank-statements/store.ts` | **Modify.** Promote `createSignedUrls` onto the `BankStatementStore` interface. |
| `lib/bank-statements/parsed-store.ts` | **Create.** Persist `parsed_statements` rows. |
| `lib/admin/audit.ts` | **Modify.** Add the `statements_parsed` action to `AuditAction`. |
| `app/api/admin/bank-statements/[batchId]/parse/route.ts` | **Create.** The gated, audited route. |
| `supabase/migrations/20260806120000_parsed_statements.sql` | **Create.** Table + audit vocabulary comment. |
| `app/page.tsx`, `components/pseo/HowItWorks.tsx` | **Modify.** Split the bundled "coming soon" claims. |
| `CLAUDE.md`, `.claude/rules/document-intake.md` | **Modify.** Correct the "UNWIRED" statements. |

---

# Task 1: Disclosure, dependency and flag — all in one commit

**Why these cannot be split.** `test/subprocessors-gate.test.ts` enforces **both** directions: a transport with a `planned` entry fails, *and* a non-existent transport with an `active` entry fails. One of its four detection signals is any `package.json` key matching `anthropic`. So the moment `@anthropic-ai/sdk` is added, the entry must already say `active` — and flipping it in an earlier commit would fail CI just as hard. Adding the dependency, flipping the disclosure, and correcting the customer-facing copy is therefore one atomic change.

**Files:**
- Modify: `package.json` (add `@anthropic-ai/sdk`)
- Create: `config/ai-parse.ts`
- Modify: `lib/env.ts` (add `ANTHROPIC_API_KEY` to `AppEnv`)
- Modify: `config/subprocessors.ts:174` (`status: "planned"` → `"active"` on the Anthropic entry)
- Modify: `app/page.tsx:49`, `components/pseo/HowItWorks.tsx:19`
- Modify: `CLAUDE.md`, `.claude/rules/document-intake.md`
- Test: `test/subprocessors-gate.test.ts` (existing — must go from passing to passing)

**Interfaces:**
- Produces: `AI_PARSE_ENABLED: boolean` from `@/config/ai-parse`; `ANTHROPIC_API_KEY` readable via `readEnv("ANTHROPIC_API_KEY")`.

- [ ] **Step 1: Confirm the gate currently passes in its `planned` state**

```bash
npx vitest run test/subprocessors-gate.test.ts --reporter=dot
```

Expected: PASS. This is the baseline — it passes because no transport exists and the entry says `planned`.

- [ ] **Step 2: Add the SDK dependency**

```bash
npm install @anthropic-ai/sdk
```

- [ ] **Step 3: Run the gate again to watch it fail**

```bash
npx vitest run test/subprocessors-gate.test.ts --reporter=dot
```

Expected: **FAIL** on `marks Anthropic active once a transport exists` — the dependency signal now fires while the entry still says `planned`. This failure is the gate doing its job; do not silence it.

- [ ] **Step 4: Flip the disclosure**

In `config/subprocessors.ts`, on the entry whose `name` is `ANTHROPIC_NAME`, change:

```ts
    status: "planned",
```

to:

```ts
    status: "active",
```

Leave every other field untouched. The `location`, `jurisdiction`, `transferMechanism` and `verifiedAgainst` fields already describe the live relationship correctly (Anthropic Ireland as counterparty, US processing, SCCs covering the onward leg).

- [ ] **Step 5: Run the gate to verify it passes again**

```bash
npx vitest run test/subprocessors-gate.test.ts --reporter=dot
```

Expected: PASS.

- [ ] **Step 6: Add `ANTHROPIC_API_KEY` to the env interface**

In `lib/env.ts`, inside `interface AppEnv`, add:

```ts
  /**
   * Anthropic API key — SERVER-ONLY secret. Used by the statement-parse transport
   * (lib/anthropic/parse-statement.ts) to send a customer's bank statement for
   * transcription. Absent ⇒ the transport is unconfigured and the parse route
   * fails closed, mirroring STRIPE_SECRET_KEY / PLAID_SECRET. Set per environment
   * with `npx wrangler secret put ANTHROPIC_API_KEY --env preview`.
   */
  ANTHROPIC_API_KEY?: string;
```

- [ ] **Step 7: Create the flag**

Create `config/ai-parse.ts`:

```ts
/**
 * ============================================================================
 *  AI STATEMENT PARSE — GO-LIVE GATE
 * ============================================================================
 *
 *  Single source of truth for whether the admin-triggered statement parse is
 *  available. Mirrors config/paper-post.ts (PAPER_POST_FLOW_ENABLED) and
 *  config/billing.ts (BILLING_ENABLED): env-driven, unset ⇒ false, so every
 *  environment is dark by default and "on for staging" stays a separate
 *  decision from "on for production".
 *
 *  While false, POST /api/admin/bank-statements/[batchId]/parse responds 404
 *  (the endpoint effectively does not exist), so no customer document can be
 *  transmitted to a third-party model however the route is reached.
 *
 *  This gates the TRANSPORT only. lib/statement-parse/ stays independently
 *  importable and its unit tests run regardless of this flag — the library is
 *  pure and sends nothing.
 * ----------------------------------------------------------------------------
 */

import { readEnv } from "@/lib/env";

/**
 * Global gate for the admin statement-parse route. Set the non-secret var
 * AI_PARSE_ENABLED="true" per environment in wrangler.jsonc. Staging first;
 * production is a later, separate decision.
 */
export const AI_PARSE_ENABLED = readEnv("AI_PARSE_ENABLED") === "true";
```

- [ ] **Step 8: Add `AI_PARSE_ENABLED` to the env interface**

In `lib/env.ts`, inside `interface AppEnv`, add:

```ts
  /**
   * Gate for the admin statement-parse route (config/ai-parse.ts). Unset/absent ⇒ off.
   * NON-secret. Staging only at first.
   */
  AI_PARSE_ENABLED?: string;
```

- [ ] **Step 9: Split the two bundled marketing claims**

Both sentences currently promise the AI review **and** the bank connection together. Only the AI half becomes true — the bank feed is still blocked on Plaid's commercial terms — so a blanket flip would claim a live feature that does not exist. `HowItWorks` renders on every pSEO trade and town page, so the error would be wide.

In `app/page.tsx:49`, replace:

```ts
    body: "Send us your bank statements and our AI will read every transaction to find the expenses you can claim. Both the AI review and a one-tap bank connection via UK Open Banking are coming soon.",
```

with:

```ts
    // The AI review is live (admin-triggered parse, config/ai-parse.ts). The bank
    // connection is NOT — it is still blocked on the provider's commercial terms, so
    // these two claims were split rather than flipped together. Do not re-merge them.
    body: "Send us your bank statements and our AI will read every transaction to find the expenses you can claim. A one-tap bank connection via UK Open Banking is coming soon.",
```

In `components/pseo/HowItWorks.tsx:19`, replace:

```ts
    body: "Send us your bank statements and our AI will read every transaction to find the expenses you can claim. Both the AI review and a one-tap UK Open Banking connection are coming soon.",
```

with:

```ts
    // See the note in app/page.tsx: the AI review is live, the bank connection is not.
    // This copy renders on every pSEO trade and town page, so an over-claim is wide.
    body: "Send us your bank statements and our AI will read every transaction to find the expenses you can claim. A one-tap UK Open Banking connection is coming soon.",
```

- [ ] **Step 10: Re-read the rendered privacy copy**

```bash
npx vitest run test/subprocessors-gate.test.ts --reporter=dot
```

Then open `app/privacy/page.tsx` and confirm the Anthropic entry now renders in the present tense (it is driven by `subprocessorsByStatus`, so the tense follows the status automatically). Confirm the sentence reads correctly for a live recipient — it should no longer say "Would be processed in…".

- [ ] **Step 11: Correct the two documentation files**

In `.claude/rules/document-intake.md`, the section headed `## Statement parsing — built as a pure library, UNWIRED` is now wrong. Change the heading to `## Statement parsing — wired behind AI_PARSE_ENABLED` and replace the sentence:

> It is **pure** — no network, no secrets, no `server-only` — and **nothing imports it**, so no document is sent anywhere and no parsed figure can reach a customer surface. There is no transport, table, route or feature flag; the transport is a later PR.

with:

> The library itself stays **pure** — no network, no secrets, no `server-only`. The transport lives outside it in [lib/anthropic/](../../lib/anthropic/), is reached only through the admin route `POST /api/admin/bank-statements/[batchId]/parse`, and is gated by `AI_PARSE_ENABLED` ([config/ai-parse.ts](../../config/ai-parse.ts)), which is unset (off) by default. Parsed output lands in `parsed_statements`. No customer surface renders a parsed figure.

In the ⛔ callout in the same file, replace "the transport is still deliberately unwired" with "the bank-statement transport is wired; **categorisation is still unwired**", and change "Wiring a transport therefore means flipping that entry to `active`" to "That entry is now `active`". Leave the ZDR and model-tier note intact.

In `CLAUDE.md`, find the statement that `lib/statement-parse/` is unwired and correct it the same way. Search for it with:

```bash
grep -n "statement-parse" CLAUDE.md
```

- [ ] **Step 12: Full gate**

```bash
npm test
npm run typecheck
npm run lint
```

Expected: all pass.

- [ ] **Step 13: Commit**

```bash
git add package.json package-lock.json config/ai-parse.ts config/subprocessors.ts lib/env.ts app/page.tsx components/pseo/HowItWorks.tsx CLAUDE.md .claude/rules/document-intake.md
git commit -m "feat(parse): disclose Anthropic as active and gate the transport

Adds @anthropic-ai/sdk, flips the sub-processor entry from planned to
active, and introduces AI_PARSE_ENABLED (default off).

These cannot be separate commits: test/subprocessors-gate.test.ts
enforces both directions, and the dependency alone trips its
package.json signal, so the disclosure has to land in the same change.

The two marketing sentences bundled the AI review with the Open Banking
connection. Only the AI half is true, so they are split rather than
flipped -- HowItWorks renders on every pSEO page."
```

---

# Task 2: The document content block (pure, no network)

**Files:**
- Create: `lib/anthropic/document-block.ts`
- Test: `lib/anthropic/document-block.test.ts`

**Interfaces:**
- Produces:
  - `MAX_DOCUMENT_BYTES: number`
  - `type StatementBlock = { type: "document"; source: { type: "base64"; media_type: "application/pdf"; data: string } } | { type: "image"; source: { type: "base64"; media_type: "image/jpeg" | "image/png"; data: string } }`
  - `buildStatementBlock(bytes: Uint8Array, mime: string): { ok: true; block: StatementBlock } | { ok: false; error: string }`

- [ ] **Step 1: Write the failing tests**

Create `lib/anthropic/document-block.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  buildStatementBlock,
  MAX_DOCUMENT_BYTES,
} from "@/lib/anthropic/document-block";

const bytes = (n: number): Uint8Array => new Uint8Array(n).fill(65);

describe("buildStatementBlock", () => {
  it("sends a PDF as a document block", () => {
    const result = buildStatementBlock(bytes(4), "application/pdf");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.block.type).toBe("document");
    expect(result.block.source.media_type).toBe("application/pdf");
    expect(result.block.source.type).toBe("base64");
  });

  it("sends a JPEG as an image block", () => {
    const result = buildStatementBlock(bytes(4), "image/jpeg");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.block.type).toBe("image");
    expect(result.block.source.media_type).toBe("image/jpeg");
  });

  it("sends a PNG as an image block", () => {
    const result = buildStatementBlock(bytes(4), "image/png");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.block.type).toBe("image");
  });

  it("base64-encodes the bytes without newlines", () => {
    // A newline in the payload is rejected by the API. Encode 200 bytes, which is
    // past the 76-char wrap point some encoders insert.
    const result = buildStatementBlock(bytes(200), "application/pdf");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.block.source.data).not.toContain("\n");
    expect(result.block.source.data).toBe(
      Buffer.from(bytes(200)).toString("base64"),
    );
  });

  it("refuses a MIME type outside the upload allowlist", () => {
    const result = buildStatementBlock(bytes(4), "text/html");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/type/i);
  });

  it("refuses a file whose encoded payload exceeds the ceiling, rather than truncating", () => {
    // The ceiling is on the ENCODED size, because that is what crosses the wire.
    const tooBig = bytes(MAX_DOCUMENT_BYTES + 1);
    const result = buildStatementBlock(tooBig, "application/pdf");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/too large/i);
  });

  it("leaves headroom below the API's 32MB request cap", () => {
    // base64 inflates by ~33%, and the block is not the only thing in the request.
    // Encoded worst case must sit clear of 32MB.
    expect(Math.ceil(MAX_DOCUMENT_BYTES / 3) * 4).toBeLessThan(32 * 1024 * 1024);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
npx vitest run lib/anthropic/document-block.test.ts --reporter=dot
```

Expected: FAIL — the module does not exist.

- [ ] **Step 3: Implement**

Create `lib/anthropic/document-block.ts`:

```ts
/**
 * Turn stored statement bytes into one Anthropic content block.
 *
 * Pure: no network, no secrets, no SDK import — so it is cheap to test exhaustively
 * and the size rule below cannot drift from the code that enforces it.
 *
 * WHY THERE IS A CEILING AT ALL. A batch can hold 12 files of 15MB each (90MB
 * aggregate, config/uploads.ts), while the Messages API caps a request at 32MB — and
 * base64 inflates a payload by roughly a third, so a 15MB PDF crosses the wire as
 * ~20MB. A whole batch therefore cannot be one request, which is why the route sends
 * one document per request and chains the results afterwards.
 *
 * AN OVERSIZE FILE IS REFUSED, NEVER TRUNCATED OR SPLIT. A partial statement handed
 * to a completeness gate is the one input that could reconcile while genuinely missing
 * transactions: the arithmetic would close over the lines that survived. Failing loudly
 * is the only safe direction.
 */

import { ALLOWED_STATEMENT_MIME } from "@/config/uploads";

/**
 * Largest RAW file we will encode and send, in bytes.
 *
 * Set from the per-file upload cap (15MB) rather than derived from the 32MB request
 * cap, because the upload flow already refuses anything larger — so this is a
 * belt-and-braces restatement, not a second, looser limit. Encoded worst case is
 * ~20MB, comfortably inside 32MB with room for the prompt and schema.
 */
export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;

/** The two content-block shapes the API accepts for our three allowed MIME types. */
export type StatementBlock =
  | {
      type: "document";
      source: {
        type: "base64";
        media_type: "application/pdf";
        data: string;
      };
    }
  | {
      type: "image";
      source: {
        type: "base64";
        media_type: "image/jpeg" | "image/png";
        data: string;
      };
    };

export type BuildBlockResult =
  | { ok: true; block: StatementBlock }
  | { ok: false; error: string };

const ALLOWED: ReadonlySet<string> = new Set(ALLOWED_STATEMENT_MIME);

/**
 * Encode one stored file as a content block, or explain why it cannot be sent.
 *
 * Error strings are operator-facing diagnostics and never contain file contents.
 */
export function buildStatementBlock(
  bytes: Uint8Array,
  mime: string,
): BuildBlockResult {
  if (!ALLOWED.has(mime)) {
    return { ok: false, error: `Unsupported file type: ${mime}` };
  }

  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    return {
      ok: false,
      error: `File too large to parse (${bytes.byteLength} bytes, limit ${MAX_DOCUMENT_BYTES}).`,
    };
  }

  // Buffer.from(...).toString("base64") emits one unbroken line. The API rejects a
  // payload containing newlines, so do not swap this for a wrapping encoder.
  const data = Buffer.from(bytes).toString("base64");

  if (mime === "application/pdf") {
    return {
      ok: true,
      block: {
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data },
      },
    };
  }

  return {
    ok: true,
    block: {
      type: "image",
      source: {
        type: "base64",
        media_type: mime as "image/jpeg" | "image/png",
        data,
      },
    },
  };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

```bash
npx vitest run lib/anthropic/document-block.test.ts --reporter=dot
```

Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/anthropic/document-block.ts lib/anthropic/document-block.test.ts
git commit -m "feat(parse): build Anthropic content blocks from stored statements

Pure MIME -> content-block mapping with the size ceiling. PDFs become
document blocks, JPEG/PNG image blocks.

An oversize file is refused rather than truncated or split: a partial
statement handed to a completeness gate can reconcile while genuinely
missing transactions, because the arithmetic closes over whatever
survived."
```

---

# Task 3: Derive the structured-output schema from the zod schema

**Why derive rather than hand-write.** The design called for a JSON schema mirroring `bankResponseSchema`, with a test asserting no amount field is numeric. Deriving it with `z.toJSONSchema()` (zod 4.4.3, available) is strictly better: amounts are `string` **because the zod schema already says so**, making the trap structurally impossible rather than caught after the fact. It also cannot drift — there is only one schema.

**Verified before writing this task**, against zod 4.4.3 with a faithful replica of the schema shape. The emission is:

- amounts → `{ anyOf: [{ type: "string" }, { type: "null" }] }` — string, never number ✅
- `required: ["transactions", "unreadable"]` — `unreadable` is required ✅
- **no** `additionalProperties` anywhere, so `closeObjects` below is load-bearing, not defensive
- a top-level `$schema` key, which is stripped (an unrecognised top-level keyword may be rejected)

> ⚠️ **One thing the probe could not settle: optional properties.** `.nullish()` fields
> (`openingBalance`, `moneyIn`, …) are emitted as nullable but **absent from `required`**.
> Some structured-output implementations insist every property appear in `required`. If the
> first real request 400s naming the schema, that is the cause — and the fix is to make the
> fields `required` while keeping them nullable (`anyOf: [string, null]` already permits the
> null), **not** to relax them to `additionalProperties: true` or drop the schema. Do not
> "fix" it by making an amount field numeric.

**Files:**
- Modify: `lib/statement-parse/bank-statement.ts` (export `bankResponseSchema` — one line)
- Create: `lib/statement-parse/response-schema.ts`
- Test: `lib/statement-parse/response-schema.test.ts`

**Interfaces:**
- Consumes: `bankResponseSchema` from `lib/statement-parse/bank-statement.ts`
- Produces: `BANK_RESPONSE_JSON_SCHEMA: Record<string, unknown>` from `lib/statement-parse/response-schema.ts`

- [ ] **Step 1: Write the failing tests**

Create `lib/statement-parse/response-schema.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { RECONCILIATION_LEAK_MARKERS } from "@/lib/statement-parse/protocol";
import { BANK_RESPONSE_JSON_SCHEMA } from "@/lib/statement-parse/response-schema";

/** Walk every node of a JSON-schema object. */
function walk(
  node: unknown,
  visit: (key: string, value: Record<string, unknown>) => void,
  key = "$root",
): void {
  if (typeof node !== "object" || node === null) return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit, key);
    return;
  }
  const obj = node as Record<string, unknown>;
  visit(key, obj);
  for (const [childKey, child] of Object.entries(obj)) {
    walk(child, visit, childKey);
  }
}

describe("BANK_RESPONSE_JSON_SCHEMA", () => {
  it("is an object schema with the transaction and unreadable arrays", () => {
    expect(BANK_RESPONSE_JSON_SCHEMA.type).toBe("object");
    const props = BANK_RESPONSE_JSON_SCHEMA.properties as Record<
      string,
      unknown
    >;
    expect(props).toHaveProperty("transactions");
    expect(props).toHaveProperty("unreadable");
  });

  it("types EVERY amount field as string, never number", () => {
    // THE trap. A JSON number is IEEE-754 the instant it is parsed, which would
    // destroy the exact-integer-pence guarantee that makes the gate's zero
    // tolerance affordable — and every test would still pass, because the
    // statements would still appear to reconcile.
    const amountKeys = [
      "openingBalance",
      "closingBalance",
      "moneyIn",
      "moneyOut",
    ];
    const offenders: string[] = [];
    walk(BANK_RESPONSE_JSON_SCHEMA, (key, value) => {
      if (!amountKeys.includes(key)) return;
      const serialised = JSON.stringify(value);
      if (/"type"\s*:\s*"number"|"type"\s*:\s*"integer"/.test(serialised)) {
        offenders.push(key);
      }
    });
    expect(offenders).toEqual([]);
  });

  it("requires `unreadable` rather than letting it default to absent", () => {
    // The library deliberately does NOT default this to []. If the key can be
    // omitted we cannot tell "read everything confidently" from "forgot to report
    // the gaps", and guessing the benign reading defeats the escape hatch.
    const required = BANK_RESPONSE_JSON_SCHEMA.required as string[];
    expect(required).toContain("unreadable");
    expect(required).toContain("transactions");
  });

  it("closes every object to additional properties", () => {
    // Structured outputs require additionalProperties: false on all objects.
    const open: string[] = [];
    walk(BANK_RESPONSE_JSON_SCHEMA, (key, value) => {
      if (value.type !== "object") return;
      if (value.additionalProperties !== false) open.push(key);
    });
    expect(open).toEqual([]);
  });

  it("carries no $schema key", () => {
    // z.toJSONSchema() emits a top-level "$schema":
    // "https://json-schema.org/draft/2020-12/schema". Structured outputs may reject
    // an unrecognised top-level keyword, and it carries no meaning for the API, so
    // it is stripped rather than sent and hoped for.
    expect(BANK_RESPONSE_JSON_SCHEMA).not.toHaveProperty("$schema");
  });

  it("expresses nullable amounts as anyOf[string, null], not as a number", () => {
    // Verified against zod 4.4.3: `.nullish()` emits
    // { anyOf: [{ type: "string" }, { type: "null" }] }. Pinning it here means a zod
    // upgrade that changed the emission to a bare `type` — or worse, coerced a
    // numeric type — fails loudly instead of silently widening the wire format.
    const props = BANK_RESPONSE_JSON_SCHEMA.properties as Record<string, unknown>;
    expect(props.openingBalance).toEqual({
      anyOf: [{ type: "string" }, { type: "null" }],
    });
  });

  it("never leaks the reconciliation rule through a field description", () => {
    // The schema is a new surface that reaches the model. A description reading
    // "must balance against the closing balance" would be exactly the leak
    // RECONCILIATION_LEAK_MARKERS exists to prevent.
    const serialised = JSON.stringify(BANK_RESPONSE_JSON_SCHEMA).toLowerCase();
    const leaked = RECONCILIATION_LEAK_MARKERS.filter((marker) =>
      serialised.includes(marker.toLowerCase()),
    );
    expect(leaked).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
npx vitest run lib/statement-parse/response-schema.test.ts --reporter=dot
```

Expected: FAIL — the module does not exist.

- [ ] **Step 3: Export the zod schema**

In `lib/statement-parse/bank-statement.ts`, find:

```ts
const bankResponseSchema = z.object({
```

and change it to:

```ts
/**
 * Exported so lib/statement-parse/response-schema.ts can derive the structured-output
 * JSON schema from it rather than hand-mirroring it. Deriving is what makes "amounts
 * are strings" structural: this schema already says `z.string()`, so no separate
 * document can disagree with it.
 */
export const bankResponseSchema = z.object({
```

- [ ] **Step 4: Implement the derivation**

Create `lib/statement-parse/response-schema.ts`:

```ts
/**
 * The structured-output JSON schema for a bank-statement parse.
 *
 * DERIVED, never hand-written. `bankResponseSchema` in bank-statement.ts is already
 * the authority on the response shape, and it already types every amount as a STRING —
 * because a JSON number becomes an IEEE-754 double the instant it is parsed, which
 * would destroy the exact-integer-pence guarantee that makes the reconciliation gate's
 * zero tolerance affordable. Deriving from it means no second document can ever
 * disagree, and the amounts-are-strings rule holds by construction rather than by
 * someone remembering it.
 *
 * This module stays PURE — it imports zod and the schema, nothing else. It is inside
 * lib/statement-parse/ deliberately, next to the schema it derives from, so the two
 * cannot drift apart in review.
 *
 * NOTE this constrains the response only. It does NOT replace validation: the model
 * can still transcribe a wrong figure in a well-formed shape, so
 * parseBankStatementResponse and reconcileBankStatement remain the authority.
 */

import { z } from "zod";
import { bankResponseSchema } from "@/lib/statement-parse/bank-statement";

/**
 * Recursively set `additionalProperties: false` on every object node.
 *
 * Structured outputs require it, and zod's emitter does not add it for us. Applied
 * after generation rather than by editing the zod schema, because `.strict()` on the
 * zod side would change PARSING behaviour (rejecting responses that carry a harmless
 * extra key) — this must only change what we ASK for, never what the validator accepts.
 */
function closeObjects(node: unknown): void {
  if (typeof node !== "object" || node === null) return;
  if (Array.isArray(node)) {
    for (const item of node) closeObjects(item);
    return;
  }
  const obj = node as Record<string, unknown>;
  if (obj.type === "object") obj.additionalProperties = false;
  for (const value of Object.values(obj)) closeObjects(value);
}

function buildSchema(): Record<string, unknown> {
  // `io: "input"` emits the shape we want the MODEL to produce (pre-transform), which
  // is the shape the validator will then read. The output variant would describe the
  // parsed result instead and would not match what we are asking for.
  const schema = z.toJSONSchema(bankResponseSchema, {
    io: "input",
    // Inline every definition. A $ref/$defs indirection is harder to eyeball in a
    // review, and this schema is small enough that inlining costs nothing.
    reused: "inline",
  }) as Record<string, unknown>;

  // zod emits a top-level "$schema" pointing at the draft. It carries no meaning for
  // the API and an unrecognised top-level keyword may be rejected outright, so drop it.
  delete schema.$schema;

  closeObjects(schema);
  return schema;
}

/** The schema sent as `output_config.format`. Frozen so no caller can mutate it. */
export const BANK_RESPONSE_JSON_SCHEMA: Record<string, unknown> = Object.freeze(
  buildSchema(),
);
```

- [ ] **Step 5: Run the tests**

```bash
npx vitest run lib/statement-parse/response-schema.test.ts --reporter=dot
```

Expected: PASS (7 tests).

If the `additionalProperties` assertion fails, `closeObjects` is not reaching a nested node; extend it rather than loosening the test.

- [ ] **Step 6: Run the whole parse-library suite to confirm the export changed nothing**

```bash
npx vitest run lib/statement-parse/ --reporter=dot
```

Expected: PASS (88 — the existing 81 plus 7 new). The baseline of 81 was measured in this worktree; if it differs, another change has landed — reconcile before continuing.

- [ ] **Step 7: Commit**

```bash
git add lib/statement-parse/bank-statement.ts lib/statement-parse/response-schema.ts lib/statement-parse/response-schema.test.ts
git commit -m "feat(parse): derive the structured-output schema from the zod schema

z.toJSONSchema() over the existing bankResponseSchema, rather than a
hand-written mirror. Amounts are then typed string BECAUSE the zod
schema says so, so the IEEE-754 trap is structural rather than caught
by a test after someone writes \"type\": \"number\".

additionalProperties is closed after generation, not via .strict() on
the zod side -- that would change what the validator ACCEPTS, and this
must only change what we ASK for."
```

---

# Task 4: The transport

**Files:**
- Create: `lib/anthropic/parse-statement.ts`
- Test: `lib/anthropic/parse-statement.test.ts`

**Interfaces:**
- Consumes: `buildStatementBlock`, `StatementBlock` (Task 2); `BANK_RESPONSE_JSON_SCHEMA` (Task 3); `buildBankStatementPrompt` from `lib/statement-parse/bank-statement`.
- Produces:
  - `PARSE_MODEL: "claude-opus-5"`
  - `type TransportResult = { ok: true; text: string; usage: { inputTokens: number; outputTokens: number } } | { ok: false; error: string }`
  - `sendStatementForParse(input: { bytes: Uint8Array; mime: string; apiKey: string; client?: MessageCreator }): Promise<TransportResult>`
  - `type MessageCreator` — the injectable seam the tests use in place of the SDK.

- [ ] **Step 1: Write the failing tests**

Create `lib/anthropic/parse-statement.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import {
  type MessageCreator,
  PARSE_MODEL,
  sendStatementForParse,
} from "@/lib/anthropic/parse-statement";

const bytes = new Uint8Array([1, 2, 3, 4]);

/** A stub standing in for the SDK's `messages.stream(...).finalMessage()`. */
function stubClient(
  final: Record<string, unknown>,
): { create: MessageCreator; calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  const create: MessageCreator = async (params) => {
    calls.push(params as Record<string, unknown>);
    return final as never;
  };
  return { create, calls };
}

const okMessage = {
  stop_reason: "end_turn",
  content: [{ type: "text", text: '{"transactions":[],"unreadable":[]}' }],
  usage: { input_tokens: 100, output_tokens: 20 },
};

describe("sendStatementForParse", () => {
  it("sends no sampling parameter of any kind", async () => {
    // temperature/top_p/top_k are REMOVED on Opus 5 and return 400. The library
    // already had PARSE_TEMPERATURE = 0 exported and it would have failed every
    // request at runtime, in a Worker, against real statements (PR #200). This is
    // the request-side half of that guard.
    const { create, calls } = stubClient(okMessage);
    await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    const body = JSON.stringify(calls[0]);
    expect(body).not.toMatch(/temperature/);
    expect(body).not.toMatch(/top_p/);
    expect(body).not.toMatch(/top_k/);
  });

  it("targets the pinned model", async () => {
    const { create, calls } = stubClient(okMessage);
    await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    expect(calls[0].model).toBe(PARSE_MODEL);
    expect(PARSE_MODEL).toBe("claude-opus-5");
  });

  it("puts the document block before the text block", async () => {
    const { create, calls } = stubClient(okMessage);
    await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    const messages = calls[0].messages as {
      content: { type: string }[];
    }[];
    expect(messages[0].content[0].type).toBe("document");
    expect(messages[0].content[1].type).toBe("text");
  });

  it("asks for the derived JSON schema", async () => {
    const { create, calls } = stubClient(okMessage);
    await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    const outputConfig = calls[0].output_config as {
      format?: { type?: string };
    };
    expect(outputConfig.format?.type).toBe("json_schema");
  });

  it("returns the response text and token usage on success", async () => {
    const { create } = stubClient(okMessage);
    const result = await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toBe('{"transactions":[],"unreadable":[]}');
    expect(result.usage.inputTokens).toBe(100);
    expect(result.usage.outputTokens).toBe(20);
  });

  it("treats a refusal as a hard failure BEFORE reading content", async () => {
    // On a refusal the content array is empty or partial, so code that indexes
    // content[0] unconditionally throws. A bank statement is plausibly the kind of
    // financial document a classifier declines.
    const { create } = stubClient({
      stop_reason: "refusal",
      stop_details: { type: "refusal", category: "cyber" },
      content: [],
      usage: { input_tokens: 10, output_tokens: 0 },
    });
    const result = await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/refus/i);
  });

  it("fails when the response was truncated by the token ceiling", async () => {
    // A truncated JSON body would otherwise reach the validator as a parse error
    // with a confusing message. Name the real cause.
    const { create } = stubClient({
      stop_reason: "max_tokens",
      content: [{ type: "text", text: '{"transactions":[' }],
      usage: { input_tokens: 100, output_tokens: 64000 },
    });
    const result = await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/too long|max_tokens|truncat/i);
  });

  it("refuses an oversize file without calling the API at all", async () => {
    const create = vi.fn();
    const result = await sendStatementForParse({
      bytes: new Uint8Array(16 * 1024 * 1024),
      mime: "application/pdf",
      apiKey: "k",
      client: create as unknown as MessageCreator,
    });
    expect(result.ok).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it("never puts file bytes in an error message", async () => {
    const result = await sendStatementForParse({
      bytes,
      mime: "text/html",
      apiKey: "k",
      client: stubClient(okMessage).create,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).not.toContain("AQIDBA==");
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
npx vitest run lib/anthropic/parse-statement.test.ts --reporter=dot
```

Expected: FAIL — the module does not exist.

- [ ] **Step 3: Implement**

Create `lib/anthropic/parse-statement.ts`:

```ts
/**
 * The statement-parse transport — the one place a customer's financial document
 * leaves this system.
 *
 * Deliberately thin. It assembles a request, sends it, and hands the raw text back;
 * every judgement about whether that text is trustworthy stays in lib/statement-parse/,
 * which is pure and independently tested. Nothing here interprets a figure.
 *
 * ⛔ NEVER SEND A SAMPLING PARAMETER. temperature, top_p and top_k are removed on
 * Opus 5 and any of them returns a 400. The parse library once exported
 * PARSE_TEMPERATURE = 0 described as "sampling temperature for every parse call";
 * passing it when wiring this transport would have failed EVERY request at runtime,
 * in a Worker, against real statements, with nothing in CI catching it (PR #200
 * removed it). A test asserts the request body carries none of the three.
 *
 * Control variance through the prompt and output_config.effort, and trust the
 * reconciliation gate rather than the sampler.
 */

import Anthropic from "@anthropic-ai/sdk";
import { buildStatementBlock } from "@/lib/anthropic/document-block";
import { buildBankStatementPrompt } from "@/lib/statement-parse/bank-statement";
import { BANK_RESPONSE_JSON_SCHEMA } from "@/lib/statement-parse/response-schema";

/** Pinned model. Opus-tier is also what a zero-data-retention org requires. */
export const PARSE_MODEL = "claude-opus-5" as const;

/**
 * Output ceiling. Generous on purpose: thinking is ON BY DEFAULT on Opus 5, and
 * max_tokens caps thinking PLUS response text together, so a statement with a couple
 * of hundred transactions needs real headroom or it truncates mid-array.
 */
const MAX_TOKENS = 64000;

/**
 * Effort. Starting at the API default and swept downward empirically — this is a rare
 * case with a hard automated correctness oracle (the reconciliation gate), so if a
 * corpus of real statements still reconciles at a lower level, the cheaper setting is
 * demonstrably safe rather than merely plausible. Record the corpus when you change it.
 */
const EFFORT = "high" as const;

/** The seam tests inject in place of the SDK. */
export type MessageCreator = (
  params: Record<string, unknown>,
) => Promise<unknown>;

export type TransportResult =
  | {
      ok: true;
      text: string;
      usage: { inputTokens: number; outputTokens: number };
    }
  | { ok: false; error: string };

interface SendInput {
  bytes: Uint8Array;
  mime: string;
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
  // Streaming, not create(): at a 64000-token ceiling a non-streaming request risks an
  // HTTP timeout, and finalMessage() gives us the assembled message either way.
  return async (params) => {
    const stream = anthropic.messages.stream(
      params as Parameters<typeof anthropic.messages.stream>[0],
    );
    return await stream.finalMessage();
  };
}

/**
 * Send one statement for transcription. Returns raw model text — NOT a parsed or
 * reconciled statement. The caller passes the text to parseBankStatementResponse.
 *
 * Every error string is an operator-facing diagnostic and never contains file
 * contents, the encoded payload, or any transcribed figure.
 */
export async function sendStatementForParse(
  input: SendInput,
): Promise<TransportResult> {
  const block = buildStatementBlock(input.bytes, input.mime);
  if (!block.ok) return { ok: false, error: block.error };

  const create = input.client ?? defaultClient(input.apiKey);

  let message: FinalMessage;
  try {
    message = (await create({
      model: PARSE_MODEL,
      max_tokens: MAX_TOKENS,
      output_config: {
        effort: EFFORT,
        format: {
          type: "json_schema",
          schema: BANK_RESPONSE_JSON_SCHEMA,
        },
      },
      messages: [
        {
          role: "user",
          content: [
            // Document first, instruction second — the documented ordering.
            block.block,
            { type: "text", text: buildBankStatementPrompt() },
          ],
        },
      ],
      // NO temperature / top_p / top_k. See the file header.
    })) as FinalMessage;
  } catch (error) {
    // Message only. An SDK error can echo request context, so do not spread it.
    const detail = error instanceof Error ? error.message : "unknown error";
    return { ok: false, error: `Parse request failed: ${detail}` };
  }

  // Check stop_reason BEFORE touching content. On a refusal the array is empty or
  // partial, so an unconditional content[0] read throws.
  if (message.stop_reason === "refusal") {
    const category = message.stop_details?.category ?? "unspecified";
    return {
      ok: false,
      error: `The model refused to process this document (category: ${category}).`,
    };
  }

  if (message.stop_reason === "max_tokens") {
    return {
      ok: false,
      error:
        "The response was truncated by the token ceiling (max_tokens) — the statement may have more transactions than one request can return.",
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

- [ ] **Step 4: Run the tests**

```bash
npx vitest run lib/anthropic/parse-statement.test.ts --reporter=dot
```

Expected: PASS (9 tests).

- [ ] **Step 5: Full gate**

```bash
npm test
npm run typecheck
npm run lint
```

- [ ] **Step 6: Commit**

```bash
git add lib/anthropic/parse-statement.ts lib/anthropic/parse-statement.test.ts
git commit -m "feat(parse): send a statement to Anthropic and return the raw text

Thin transport: assemble, send, hand the text back. Every judgement about
whether the text is trustworthy stays in the pure library.

Three things the current API forces, each with a test:
- no sampling parameter (temperature/top_p/top_k 400 on Opus 5)
- stop_reason checked BEFORE content, since a refusal leaves content
  empty or partial and content[0] would throw
- streaming, because thinking is on by default and max_tokens caps
  thinking plus output together"
```

---

# Task 5: Migration — `parsed_statements` and the audit vocabulary

**Files:**
- Create: `supabase/migrations/20260806120000_parsed_statements.sql`
- Modify: `lib/admin/audit.ts` (add `statements_parsed` to `AuditAction`)

**Interfaces:**
- Produces: table `public.parsed_statements`; audit action `"statements_parsed"`.

- [ ] **Step 1: Confirm no other branch is mid-migration against quibo-test**

```bash
git fetch --prune
git branch -a --sort=-committerdate | head
```

Only proceed if no other in-flight branch adds a migration. Concurrent migrations against the shared `quibo-test` project are what make the `develop` Deploy fail at "Apply database migrations" and require hand-repairing orphan history rows.

- [ ] **Step 2: Write the migration**

Create `supabase/migrations/20260806120000_parsed_statements.sql`:

```sql
-- Parsed bank statements — the output of the AI parse transport.
--
-- ONE ROW PER FILE, not per batch. A batch can be partial: three statements
-- reconcile and one fails, and the per-file row is what tells an operator WHICH
-- one and WHY. A batch-level row would collapse that into a single opaque failure
-- and force a re-parse of the files that were fine.
--
-- FAILURES ARE STORED, WITH THEIR CODE. A failed reconciliation is a finding, not
-- an absence: the discrepancy is very often the missing transaction's exact value,
-- which is what lets someone find it. Discarding it would make a failed parse
-- indistinguishable from one never attempted.
--
-- THE RAW MODEL TEXT IS NOT STORED. It is the same financial data in a second
-- shape; the validated structure plus the recon code answers every question it
-- would, without doubling the retention surface.
--
-- Same posture as every other table here: RLS on with NO policies and the
-- PostgREST grants revoked, so the service-role client on the server is the only
-- reader. Append-only, like admin_audit_log — a re-parse writes a NEW row, so the
-- history of what was sent and what came back stays intact.
--
-- No FK on lead_id, following admin_audit_log: history should not be nullable from
-- under us by a delete elsewhere.

create table if not exists public.parsed_statements (
  id uuid primary key default gen_random_uuid(),

  -- The bank_statement_uploads batch this file belongs to.
  batch_id uuid not null,

  -- Denormalised for querying by lead without a join. No FK, deliberately.
  lead_id uuid,

  -- Which object in the private `bank-statements` bucket this row describes.
  file_path text not null,

  -- 'reconciled' = passed its own balance gate; 'failed' = did not.
  outcome text not null check (outcome in ('reconciled', 'failed')),

  -- The BankReconCode when failed (balance_mismatch | declared_unreadable |
  -- missing_balances), or a transport-stage reason. Null when reconciled.
  -- No CHECK constraint: a vocabulary drift here would take the parse route down,
  -- and the TS union in lib/statement-parse/types.ts is the source of truth.
  recon_code text,

  -- Operator-facing diagnostic. NEVER contains file contents or a transcribed figure.
  detail text,

  -- The validated ParsedBankStatement. Amounts are integer pence.
  parsed jsonb,

  -- Which model actually produced it, so a later behaviour change is attributable.
  model text not null,

  -- { inputTokens, outputTokens } — cost attribution, no PII.
  usage jsonb,

  parsed_at timestamptz not null default now()
);

create index if not exists parsed_statements_batch_id_idx
  on public.parsed_statements (batch_id);

create index if not exists parsed_statements_lead_id_idx
  on public.parsed_statements (lead_id);

alter table public.parsed_statements enable row level security;

-- No anon Supabase client exists in this codebase, so these grants are pure surplus
-- attack surface. Same hardening as admin_audit_log and the CIS PII tables.
revoke all on public.parsed_statements from anon, authenticated;

-- Append-only. The service role bypasses RLS, so without this trigger the record of
-- what was sent to a third-party processor could be rewritten after the fact.
create or replace function public.tg_parsed_statements_append_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'parsed_statements is append-only (attempted %)', tg_op;
end;
$$;

create trigger parsed_statements_append_only
  before update or delete on public.parsed_statements
  for each row execute function public.tg_parsed_statements_append_only();

revoke all on function public.tg_parsed_statements_append_only() from anon, authenticated;

-- Audit vocabulary: 'statements_parsed' joins the AuditAction union in
-- lib/admin/audit.ts. Recorded because it is the moment a customer's financial
-- document leaves this system for a third-party processor — a larger event than a
-- staff member reading one, which is already logged as file_opened.
comment on table public.parsed_statements is
  'One row per parsed statement file. Append-only. See .claude/rules/document-intake.md.';
```

- [ ] **Step 3: Add the audit action**

In `lib/admin/audit.ts`, add to the `AuditAction` union, after `upload_link_generated`:

```ts
  // A customer's bank statement was transmitted to Anthropic for transcription.
  // Recorded because it is the moment financial data leaves this system for a
  // third-party processor — a larger event than a staff member reading the file,
  // which is already covered by file_opened. Written BEFORE the transmission and
  // fail-closed: see the route header for why the order inverts file-url's.
  | "statements_parsed";
```

- [ ] **Step 4: Apply the migration to quibo-test**

```bash
npm run db:push
```

Expected: applies cleanly. If it reports drift or an orphan history row, stop — another branch has touched `quibo-test`; resolve that before continuing.

- [ ] **Step 5: Verify the append-only trigger actually bites**

Run against quibo-test (psql or the Supabase SQL editor):

```sql
insert into public.parsed_statements (batch_id, file_path, outcome, model)
values (gen_random_uuid(), 'test/probe.pdf', 'reconciled', 'probe');

-- Both of these MUST raise:
update public.parsed_statements set outcome = 'failed' where model = 'probe';
delete from public.parsed_statements where model = 'probe';
```

Expected: the insert succeeds; the update and delete each raise `parsed_statements is append-only`. A trigger that does not fire is worse than no trigger, because it reads as protection.

- [ ] **Step 6: Regenerate types and run the gate**

```bash
npm run db:types
npm test
npm run typecheck
npm run lint
```

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20260806120000_parsed_statements.sql lib/admin/audit.ts
git commit -m "feat(parse): add the parsed_statements table

One row per FILE, not per batch, so a partial batch says which statement
failed and why rather than collapsing into one opaque failure.

Failures are stored with their recon code: the discrepancy is very often
the missing transaction's exact value, which is what makes it findable.
Raw model text is not stored -- same data, second shape, doubled
retention surface for no diagnostic gain.

Append-only, RLS on with no policies, grants revoked. Adds the
statements_parsed audit action."
```

---

# Task 6: Persist parsed statements, and expose the signed-URL reader

**Files:**
- Modify: `lib/bank-statements/store.ts` (promote `createSignedUrls` onto the interface; add a batch reader)
- Create: `lib/bank-statements/parsed-store.ts`
- Test: `lib/bank-statements/parsed-store.test.ts`

**Interfaces:**
- Consumes: `getServiceSupabase` from `@/lib/supabase/server`.
- Produces:
  - On `BankStatementStore`: `createSignedUrls(uploadId: string): Promise<string[]>`, `getBatch(uploadId: string): Promise<BatchRow | null>`
  - `interface BatchRow { id: string; leadId: string | null; files: { name: string; type: string; size: number; path: string }[] }`
  - `recordParsedStatement(row: ParsedStatementRow): Promise<boolean>` from `parsed-store.ts`
  - `interface ParsedStatementRow { batchId: string; leadId: string | null; filePath: string; outcome: "reconciled" | "failed"; reconCode: string | null; detail: string | null; parsed: unknown; model: string; usage: { inputTokens: number; outputTokens: number } | null }`

- [ ] **Step 1: Write the failing tests**

Create `lib/bank-statements/parsed-store.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { buildParsedStatementInsert } from "@/lib/bank-statements/parsed-store";

describe("buildParsedStatementInsert", () => {
  it("maps a reconciled outcome with no code", () => {
    const row = buildParsedStatementInsert({
      batchId: "b1",
      leadId: "l1",
      filePath: "l1/b1/jan.pdf",
      outcome: "reconciled",
      reconCode: null,
      detail: null,
      parsed: { transactions: [] },
      model: "claude-opus-5",
      usage: { inputTokens: 10, outputTokens: 2 },
    });
    expect(row.batch_id).toBe("b1");
    expect(row.outcome).toBe("reconciled");
    expect(row.recon_code).toBeNull();
    expect(row.model).toBe("claude-opus-5");
    expect(row.usage).toEqual({ inputTokens: 10, outputTokens: 2 });
  });

  it("carries the recon code and detail on a failure", () => {
    const row = buildParsedStatementInsert({
      batchId: "b1",
      leadId: null,
      filePath: "l1/b1/mar.pdf",
      outcome: "failed",
      reconCode: "balance_mismatch",
      detail: "Discrepancy of 4250 pence",
      parsed: null,
      model: "claude-opus-5",
      usage: null,
    });
    expect(row.outcome).toBe("failed");
    expect(row.recon_code).toBe("balance_mismatch");
    expect(row.detail).toBe("Discrepancy of 4250 pence");
    expect(row.lead_id).toBeNull();
  });

  it("never carries a raw model response field", () => {
    // Storing the raw text would be the same financial data in a second shape.
    const row = buildParsedStatementInsert({
      batchId: "b1",
      leadId: "l1",
      filePath: "p",
      outcome: "reconciled",
      reconCode: null,
      detail: null,
      parsed: {},
      model: "claude-opus-5",
      usage: null,
    });
    expect(Object.keys(row)).not.toContain("raw");
    expect(Object.keys(row)).not.toContain("response");
    expect(Object.keys(row)).not.toContain("text");
  });
});
```

- [ ] **Step 2: Run to verify failure**

```bash
npx vitest run lib/bank-statements/parsed-store.test.ts --reporter=dot
```

Expected: FAIL — module does not exist.

- [ ] **Step 3: Implement the parsed store**

Create `lib/bank-statements/parsed-store.ts`:

```ts
/**
 * Persistence for parsed statements.
 *
 * Server-side only (service-role client). One row per FILE — see the migration
 * header for why a batch-level row would be the wrong shape.
 *
 * The row-building half is split out as a pure function so the column mapping is
 * unit-testable without a database, in particular the assertion that no raw model
 * response ever reaches a column.
 */

import { getServiceSupabase } from "@/lib/supabase/server";

export interface ParsedStatementRow {
  batchId: string;
  leadId: string | null;
  filePath: string;
  outcome: "reconciled" | "failed";
  /** BankReconCode when the gate failed, or a transport-stage reason. */
  reconCode: string | null;
  /** Operator-facing diagnostic. NEVER file contents or a transcribed figure. */
  detail: string | null;
  /** The validated ParsedBankStatement, or null when nothing usable came back. */
  parsed: unknown;
  model: string;
  usage: { inputTokens: number; outputTokens: number } | null;
}

/** Map the domain shape to the table's columns. Pure, so the mapping is testable. */
export function buildParsedStatementInsert(
  row: ParsedStatementRow,
): Record<string, unknown> {
  return {
    batch_id: row.batchId,
    lead_id: row.leadId,
    file_path: row.filePath,
    outcome: row.outcome,
    recon_code: row.reconCode,
    detail: row.detail,
    parsed: row.parsed,
    model: row.model,
    usage: row.usage,
  };
}

/**
 * Append one parsed-statement row. Returns whether it was recorded.
 *
 * Never throws: a persistence failure must not turn a completed parse into a 500,
 * because the document has already been transmitted by that point and the caller
 * needs to report that truthfully. Mirrors logAdminAction's contract.
 */
export async function recordParsedStatement(
  row: ParsedStatementRow,
): Promise<boolean> {
  const svc = getServiceSupabase();
  if (!svc) {
    console.error("[parse] Supabase not configured; result not recorded");
    return false;
  }

  const { error } = await svc
    .from("parsed_statements")
    .insert(buildParsedStatementInsert(row));

  if (error) {
    // Message only — never the row, which holds transcribed figures.
    console.error("[parse] parsed_statements insert failed", error.message);
    return false;
  }
  return true;
}
```

- [ ] **Step 4: Run the tests**

```bash
npx vitest run lib/bank-statements/parsed-store.test.ts --reporter=dot
```

Expected: PASS (3 tests).

- [ ] **Step 5: Promote `createSignedUrls` and add `getBatch` to the interface**

In `lib/bank-statements/store.ts`, add to the `BankStatementStore` interface:

```ts
export interface BatchRow {
  id: string;
  leadId: string | null;
  files: { name: string; type: string; size: number; path: string }[];
}

export interface BankStatementStore {
  /** Accept one batch of statements for a lead: validate, store files, record the batch. */
  submitStatements(
    input: SubmitStatementsInput,
  ): Promise<SubmitStatementsResult>;

  /**
   * Read one batch's metadata. Used by the parse route to learn which objects to
   * fetch. Returns null when the batch does not exist.
   */
  getBatch(uploadId: string): Promise<BatchRow | null>;

  /**
   * Short-lived signed URLs for a batch's files, in the same order as `files`.
   *
   * Promoted onto the interface by the parse transport — it was written for exactly
   * this and sat unused on the concrete class. Keeps the bucket private: signed URLs
   * only, never a public bucket.
   */
  createSignedUrls(uploadId: string): Promise<string[]>;
}
```

Add to `MemoryBankStatementStore` (the stub has no storage, so both are empty):

```ts
  async getBatch(): Promise<BatchRow | null> {
    // The stub persists nothing across calls, so there is no batch to return.
    return null;
  }

  async createSignedUrls(): Promise<string[]> {
    return [];
  }
```

Add `getBatch` to `SupabaseBankStatementStore` (its `createSignedUrls` already exists — leave it, and delete the now-stale "Not consumed by any route yet" sentence from its docblock):

```ts
  async getBatch(uploadId: string): Promise<BatchRow | null> {
    const { data, error } = await this.client
      .from("bank_statement_uploads")
      .select("id, lead_id, files")
      .eq("id", uploadId)
      .maybeSingle();
    if (error || !data) return null;
    return {
      id: String(data.id),
      leadId: data.lead_id ? String(data.lead_id) : null,
      files: (data.files ?? []) as BatchRow["files"],
    };
  }
```

- [ ] **Step 6: Full gate**

```bash
npm test
npm run typecheck
npm run lint
```

- [ ] **Step 7: Commit**

```bash
git add lib/bank-statements/store.ts lib/bank-statements/parsed-store.ts lib/bank-statements/parsed-store.test.ts
git commit -m "feat(parse): persist parsed statements and expose the batch reader

createSignedUrls was written for this task and has sat unused on the
concrete class since it was added; promoting it onto the interface is
what lets the route reach it through getBankStatementStore().

The column mapping is a pure function so it can be unit-tested without a
database -- including the assertion that no raw model response reaches a
column."
```

---

# Task 7: The route

**Files:**
- Create: `app/api/admin/bank-statements/[batchId]/parse/route.ts`
- Test: `app/api/admin/bank-statements/[batchId]/parse/route.test.ts`

**Interfaces:**
- Consumes: `requireAdminApi`; `logAdminAction`; `AI_PARSE_ENABLED`; `readEnv`; `getBankStatementStore`; `recordParsedStatement`; `sendStatementForParse`; `parseBankStatementResponse`, `reconcileBankStatement`, `reconcileBankBatch` from the parse library.
- Produces: `POST /api/admin/bank-statements/[batchId]/parse` returning `{ batch: "reconciled" | "partial" | "failed", files: { path, outcome, reconCode, detail }[] }`.

- [ ] **Step 1: Write the failing tests**

Create `app/api/admin/bank-statements/[batchId]/parse/route.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import { classifyBatch } from "@/app/api/admin/bank-statements/[batchId]/parse/route";

describe("classifyBatch", () => {
  it("is reconciled only when every file reconciled AND the chain held", () => {
    expect(
      classifyBatch({ total: 3, reconciled: 3, chainHeld: true }),
    ).toBe("reconciled");
  });

  it("is partial when some files reconciled and some did not", () => {
    expect(
      classifyBatch({ total: 4, reconciled: 3, chainHeld: false }),
    ).toBe("partial");
  });

  it("is failed when nothing reconciled", () => {
    expect(
      classifyBatch({ total: 3, reconciled: 0, chainHeld: false }),
    ).toBe("failed");
  });

  it("is partial when every file reconciled but the batch chain broke", () => {
    // A missing month leaves each statement individually valid while the run has a
    // hole in it. Calling that "reconciled" would let a year with a gap flow onward.
    expect(
      classifyBatch({ total: 3, reconciled: 3, chainHeld: false }),
    ).toBe("partial");
  });

  it("is failed for an empty batch", () => {
    // An empty batch is not a reconciled year — the library's own empty_batch rule.
    expect(
      classifyBatch({ total: 0, reconciled: 0, chainHeld: false }),
    ).toBe("failed");
  });
});
```

- [ ] **Step 2: Run to verify failure**

```bash
npx vitest run "app/api/admin/bank-statements/[batchId]/parse/route.test.ts" --reporter=dot
```

Expected: FAIL — the module does not exist.

- [ ] **Step 3: Implement the route**

Create `app/api/admin/bank-statements/[batchId]/parse/route.ts`:

```ts
/**
 * POST /api/admin/bank-statements/[batchId]/parse — transcribe one batch.
 *
 * Admin-triggered rather than customer-facing, deliberately. There are no Queues,
 * Durable Objects or Workflows bound in this Worker, and a multi-page statement
 * parsed with thinking on runs well past Cloudflare's ~100s origin timeout — so a
 * synchronous customer request would 524. Putting a staff member on the other end
 * makes the latency acceptable and keeps unsigned figures away from subbies. It also
 * matches the First-20 concierge model, where each case is handled by hand anyway.
 *
 * ---------------------------------------------------------------------------
 * THE AUDIT ORDER INVERTS app/api/admin/file-url/route.ts, ON PURPOSE.
 * ---------------------------------------------------------------------------
 * That route mints, then logs, then discloses, reasoning that a signed URL it
 * withholds cost nothing — so logging first would risk a row asserting a disclosure
 * that never happened.
 *
 * Here the transmission IS the disclosure, and it cannot be recalled: once a
 * customer's bank statement has reached a third-party processor there is no
 * withholding it. So this route logs BEFORE it transmits, and records a follow-up
 * `failed` row if the send then fails. A trail that occasionally over-reports an
 * attempt is the right trade when the alternative is a silent, irreversible
 * disclosure.
 *
 * It is fail-closed for the same reason as the three credential routes: no audit
 * row, no transmission. The case is stronger here — file-url logs a staff member
 * reading a document they are entitled to read; this logs financial data leaving
 * the system boundary entirely.
 *
 * FILES ARE PROCESSED SEQUENTIALLY. A Worker has 128MB, and a file is held twice
 * while in flight (raw bytes plus its ~33%-larger base64), so a 15MB PDF occupies
 * ~35MB alone. Fanning out over a 12-file batch would exhaust memory.
 *
 * IMPORTANT: never log file contents or any transcribed figure.
 */

import { type NextRequest, NextResponse } from "next/server";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { sendStatementForParse } from "@/lib/anthropic/parse-statement";
import { recordParsedStatement } from "@/lib/bank-statements/parsed-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { readEnv } from "@/lib/env";
import {
  parseBankStatementResponse,
  reconcileBankBatch,
  reconcileBankStatement,
} from "@/lib/statement-parse/bank-statement";
import type { ParsedBankStatement } from "@/lib/statement-parse/types";

export const dynamic = "force-dynamic";

const MODEL_FOR_RECORD = "claude-opus-5";

export type BatchOutcome = "reconciled" | "partial" | "failed";

/**
 * Classify a batch from its per-file tallies.
 *
 * Exported so the rule is unit-testable without a database or a network call. Note
 * "every file reconciled" is NOT sufficient: the batch chain chains each statement's
 * closing balance to the next one's opening balance and checks the periods join up,
 * so a missing month leaves every individual statement valid while the run has a hole
 * in it. That case must not read as reconciled, or a year with a gap flows onward and
 * silently under-claims.
 */
export function classifyBatch(counts: {
  total: number;
  reconciled: number;
  chainHeld: boolean;
}): BatchOutcome {
  if (counts.total === 0) return "failed";
  if (counts.reconciled === 0) return "failed";
  if (counts.reconciled === counts.total && counts.chainHeld) {
    return "reconciled";
  }
  return "partial";
}

interface FileReport {
  path: string;
  outcome: "reconciled" | "failed";
  reconCode: string | null;
  detail: string | null;
}

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ batchId: string }> },
) {
  // The dashboard gate and the admin role, in one call.
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  // The transport's own gate, separate from the dashboard's. While off, the endpoint
  // effectively does not exist, so no document can be transmitted however it is reached.
  if (!AI_PARSE_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }

  const apiKey = readEnv("ANTHROPIC_API_KEY");
  if (!apiKey) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  const { batchId } = await context.params;
  const store = getBankStatementStore();
  const batch = await store.getBatch(batchId);
  if (!batch) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const signedUrls = await store.createSignedUrls(batchId);
  const reports: FileReport[] = [];
  const reconciled: ParsedBankStatement[] = [];

  // Sequential: see the header note on Worker memory.
  for (const [index, file] of batch.files.entries()) {
    const url = signedUrls[index];

    const fail = async (
      reconCode: string,
      detail: string,
    ): Promise<void> => {
      reports.push({
        path: file.path,
        outcome: "failed",
        reconCode,
        detail,
      });
      await recordParsedStatement({
        batchId,
        leadId: batch.leadId,
        filePath: file.path,
        outcome: "failed",
        reconCode,
        detail,
        parsed: null,
        model: MODEL_FOR_RECORD,
        usage: null,
      });
    };

    if (!url) {
      await fail("file_unavailable", "Could not read the stored file.");
      continue;
    }

    const response = await fetch(url);
    if (!response.ok) {
      await fail("file_unavailable", "Could not read the stored file.");
      continue;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());

    // Log BEFORE transmitting, and fail closed. See the header.
    const recorded = await logAdminAction({
      action: "statements_parsed",
      actor: profile,
      subjectType: "file",
      subjectId: `bank-statements/${file.path}`,
      leadId: batch.leadId,
      // Metadata: size, type, model. NEVER contents or a transcribed figure.
      metadata: { bytes: file.size, mime: file.type, model: MODEL_FOR_RECORD },
    });
    if (!recorded) {
      console.error(
        "[audit] statement parse withheld — audit row could not be written",
        { actor: profile.email, path: file.path },
      );
      return NextResponse.json(
        { error: "audit_unavailable" },
        { status: 503 },
      );
    }

    const sent = await sendStatementForParse({
      bytes,
      mime: file.type,
      apiKey,
    });
    if (!sent.ok) {
      await logAdminAction({
        action: "statements_parsed",
        actor: profile,
        subjectType: "file",
        subjectId: `bank-statements/${file.path}`,
        leadId: batch.leadId,
        outcome: "failed",
        metadata: { model: MODEL_FOR_RECORD },
      });
      await fail("transport_failed", sent.error);
      continue;
    }

    const parsed = parseBankStatementResponse(sent.text);
    if (!parsed.ok) {
      await fail("invalid_response", parsed.error);
      continue;
    }

    const outcome = reconcileBankStatement(parsed.value);
    if (outcome.status === "unreconciled") {
      const first = outcome.issues[0];
      reports.push({
        path: file.path,
        outcome: "failed",
        reconCode: first?.code ?? null,
        detail: first?.detail ?? null,
      });
      await recordParsedStatement({
        batchId,
        leadId: batch.leadId,
        filePath: file.path,
        outcome: "failed",
        reconCode: first?.code ?? null,
        detail: first?.detail ?? null,
        parsed: outcome.statement,
        model: MODEL_FOR_RECORD,
        usage: sent.usage,
      });
      continue;
    }

    reconciled.push(outcome.statement);
    reports.push({
      path: file.path,
      outcome: "reconciled",
      reconCode: null,
      detail: null,
    });
    await recordParsedStatement({
      batchId,
      leadId: batch.leadId,
      filePath: file.path,
      outcome: "reconciled",
      reconCode: null,
      detail: null,
      parsed: outcome.statement,
      model: MODEL_FOR_RECORD,
      usage: sent.usage,
    });
  }

  // The chain runs only over a complete set — its whole purpose is joining each
  // statement to the next, which is meaningless across a gap.
  const chainHeld =
    reconciled.length === batch.files.length && batch.files.length > 0
      ? reconcileBankBatch(reconciled).status === "reconciled"
      : false;

  return NextResponse.json({
    batch: classifyBatch({
      total: batch.files.length,
      reconciled: reconciled.length,
      chainHeld,
    }),
    files: reports,
  });
}
```

- [ ] **Step 4: Run the tests**

```bash
npx vitest run "app/api/admin/bank-statements/[batchId]/parse/route.test.ts" --reporter=dot
```

Expected: PASS (5 tests).

- [ ] **Step 5: Full gate**

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

Expected: all pass. `npm run build` matters here — a new dynamic route under `app/api/` is the kind of thing that compiles in isolation but fails the OpenNext build.

- [ ] **Step 6: Commit**

```bash
git add "app/api/admin/bank-statements/[batchId]/parse/route.ts" "app/api/admin/bank-statements/[batchId]/parse/route.test.ts"
git commit -m "feat(parse): add the admin statement-parse route

Gated by AI_PARSE_ENABLED on top of the shared admin gate, so the
endpoint does not exist until a deliberate per-environment flip.

Logs BEFORE transmitting and fails closed, inverting file-url's
mint-log-disclose order: there, a withheld URL cost nothing; here the
transmission IS the disclosure and cannot be recalled.

Files are processed sequentially -- a 15MB PDF occupies ~35MB while held
as bytes plus base64, so fanning out a 12-file batch would exhaust the
Worker's 128MB.

A batch is 'reconciled' only when every file passed AND the chain held:
a missing month leaves each statement individually valid while the run
has a hole in it."
```

---

# Task 8: Ship

- [ ] **Step 1: Full pre-PR gate**

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

All four must pass. If any fails, stop and fix — do not open the PR around a failure.

- [ ] **Step 2: Confirm no stale markers or debug output remain**

```bash
grep -rn "TODO(parse)\|console.log" lib/anthropic/ "app/api/admin/bank-statements/" lib/bank-statements/parsed-store.ts
```

Expected: no matches. `console.error` is fine and intended; `console.log` is not.

- [ ] **Step 3: Confirm the disclosure and the transport agree**

```bash
npx vitest run test/subprocessors-gate.test.ts --reporter=dot
```

Expected: PASS with the entry at `active`. This is the check that the whole PR exists to satisfy.

- [ ] **Step 4: Set the staging secret and var**

Out of band, before deploying:

```bash
npx wrangler secret put ANTHROPIC_API_KEY --env preview
```

Add to `wrangler.jsonc` under `env.preview.vars`:

```jsonc
        // Admin-triggered AI statement parse (config/ai-parse.ts). STAGING ONLY for
        // now — production is a separate decision once the effort sweep has run
        // against a real corpus. Also needs the ANTHROPIC_API_KEY secret on --env
        // preview, or the route 503s.
        "AI_PARSE_ENABLED": "true",
```

Deliberately **not** added to `env.production.vars`.

- [ ] **Step 5: Push and open the PR**

```bash
git push -u origin HEAD
gh pr create --draft --title "feat(parse): wire the AI statement-parse transport" --body "$(cat <<'BODY'
`lib/statement-parse/` has been complete and unimported since PR #194. This makes it reachable.

An admin action on a bank-statement batch sends each file to Anthropic, validates and reconciles it through the existing pure library, and stores the outcome. Bank statements only; categorisation follows separately once the gate is proven against real documents.

Design: `docs/superpowers/specs/2026-08-06-ai-parse-transport-design.md`
Plan: `docs/superpowers/plans/2026-08-06-ai-parse-transport.md`

## Three things that shaped the design

**A batch cannot be one request.** Uploads allow 12 × 15MB (90MB), the API caps a request at 32MB, and base64 inflates by ~33%. So it is one document per request, processed sequentially to bound Worker memory, with `reconcileBankBatch` chaining afterwards. The Files API would lift the ceiling but persists statements at Anthropic until deleted, which the privacy disclosure would then have to state.

**Amounts are typed `string` by construction.** The structured-output schema is derived from the existing zod schema with `z.toJSONSchema()` rather than hand-mirrored, so the IEEE-754 trap is structurally impossible instead of caught by a test after someone writes `"type": "number"`.

**The audit order inverts `file-url`'s.** That route mints, logs, then discloses, because a withheld URL costs nothing. Here the transmission *is* the disclosure and cannot be recalled, so this route logs before transmitting and is fail-closed.

## Gating

Off everywhere by default. `AI_PARSE_ENABLED` is set on staging only; production is a separate decision after the effort sweep runs against a real corpus. The Anthropic sub-processor entry flips to `active` in the same commit as the dependency, because the CI gate enforces both directions.

## Still to do outside this PR

- Request zero data retention before real statements flow (Opus 5 is ZDR-eligible; Fable 5 is not).
- Run the effort sweep and record the corpus.
- Categorise transport.
BODY
)"
```

- [ ] **Step 6: Verify against a real statement on staging**

Once deployed, open a lead with a bank-statement batch on `staging.quibo.co.uk/admin`, trigger the parse, and confirm: a `parsed_statements` row per file, an `admin_audit_log` row per file preceding it, and a batch classification that matches what the statements actually are. Check the Worker logs contain no file contents and no transcribed figure.

---

## Self-Review

**Spec coverage.** Every section of the design maps to a task: §1 scope (Tasks 2–7 are bank-only); §2 admin-triggered (Task 7); §3 flow (Task 7); §4 one-document-per-request and sequential processing (Tasks 2, 7); §5 model/params/no-sampling (Task 4); §6 structured outputs and the amounts trap (Task 3); §7 flag/disclosure/copy/docs (Task 1); §8 audit inversion (Tasks 5, 7); §9 storage (Tasks 5, 6); §10 partial batches (Tasks 5, 7); §11 failure handling (Tasks 4, 7); §12 tests (throughout); §13 sequencing (Task 5 Step 1, Task 8).

**Two deviations from the spec, both improvements, both deliberate:**

1. **The JSON schema is derived, not hand-written.** The spec called for a mirror plus a test asserting amounts are non-numeric. `z.toJSONSchema()` is available in zod 4.4.3, so deriving makes the property structural. It costs a one-line export from `bank-statement.ts`, which the spec's "the libraries do not change" claim did not anticipate — that claim is now "unchanged except for exporting a schema it already defines".
2. **The disclosure flip moved from last to first.** The spec listed it under §7 alongside the copy changes, which reads as end-of-PR work. It cannot be: the gate enforces both directions, so the commit adding `@anthropic-ai/sdk` must already say `active`. Task 1 therefore front-loads all of it.

**Placeholder scan.** No TBDs. Every code step carries the actual content. The two places a reader might expect hand-waving — "add error handling" and "write tests for the above" — are instead the explicit failure table in Task 7's implementation and the named test bodies in every task.

**Type consistency.** `TransportResult`, `StatementBlock`, `ParsedStatementRow`, `BatchRow`, `BatchOutcome` are each defined once and referenced by the same name thereafter. `sendStatementForParse` takes `{ bytes, mime, apiKey, client? }` in Task 4 and is called with exactly those in Task 7. `recordParsedStatement` takes `ParsedStatementRow` in Task 6 and is called with all ten fields in Task 7. `classifyBatch` takes `{ total, reconciled, chainHeld }` in both its test and its caller.
