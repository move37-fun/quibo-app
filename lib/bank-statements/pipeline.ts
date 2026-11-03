/**
 * The shared orchestrations behind the admin bank-statement AI routes: `runParseFile`
 * (transcribe ONE file from a batch) and `runCategorize` (classify ONE batch's
 * money-out lines into Aaron's HMRC expense categories).
 *
 * Both were extracted from their admin routes so a background runner can perform
 * EXACTLY the work the route performs. Two implementations of "transmit a customer's
 * financial data to a third-party model" would drift, and one of them would eventually
 * lose a guard — so there is one of each, and each route keeps only what is genuinely
 * about being an admin request (`requireAdminApi()` and body validation).
 *
 * Each takes an `actor: Profile | null` and does NOT know how identity was
 * established. That is what lets a background caller pass a system actor without
 * either function gaining a second notion of who is allowed to run it.
 *
 * ⚠️ THE ARGUMENT FOR A FUNCTION'S ORDERING, REFUSALS AND AUDIT DISCIPLINE LIVES ON
 * THAT FUNCTION'S OWN DOC COMMENT, never here — including what must never be logged,
 * which is a DIFFERENT list for each of the two disclosures (file contents and
 * transcribed figures for the parse; a merchant key, narrative or amount for the
 * categorise). Read the one you are about to change.
 */

import { AI_PARSE_ENABLED, isAiParseEnabled } from "@/config/ai-parse";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import {
  EXPENSE_CATEGORIZE_ENABLED,
  isExpenseCategorizeEnabled,
} from "@/config/expense-categorize";
import type { AuditActor } from "@/lib/admin/audit";
import { logAdminAction } from "@/lib/admin/audit";
import { fetchById } from "@/lib/admin/data";
import type { FileReport } from "@/lib/admin/parse-view";
import {
  resolveLivePromptVersion,
  resolveTestPromptVersion,
} from "@/lib/ai-testing/prompts";
import {
  type RequestSnapshot,
  sha256Bytes,
} from "@/lib/ai-testing/request-snapshot";
import {
  CATEGORIZE_MODEL,
  sendGroupsForCategorize,
} from "@/lib/anthropic/categorize-groups";
import {
  PARSE_MODEL,
  sendCardStatementForParse,
  sendStatementForParse,
} from "@/lib/anthropic/parse-statement";
import {
  assessBatchForGrouping,
  summarizeParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import {
  getParsedStatementsForBatch,
  recordParsedStatement,
  type StatementSourceType,
} from "@/lib/bank-statements/parsed-store";
import {
  beginBankParseExecution,
  finishBankParseExecution,
} from "@/lib/bank-statements/prompt-recovery";
import { summarizeProposals } from "@/lib/bank-statements/proposal-status";
import {
  getProposalsForBatch,
  type ProposalRow,
  recordProposals,
} from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { readEnv } from "@/lib/env";
import { candidateLinesForVerdict } from "@/lib/expense-categorize/candidate-lines";
import { categorizeGroups } from "@/lib/expense-categorize/categorize";
import { groupCandidates } from "@/lib/expense-categorize/merchant";
import { linesInTaxYear } from "@/lib/expense-categorize/tax-year-lines";
import {
  parseBankStatementResponse,
  reconcileBankStatement,
} from "@/lib/statement-parse/bank-statement";
import {
  parseCardStatementResponse,
  reconcileCardStatement,
} from "@/lib/statement-parse/card-statement";
import type {
  ParsedBankStatement,
  ParsedCardStatement,
  ParseResult,
  ReconOutcome,
} from "@/lib/statement-parse/types";

/**
 * `FileReport` is NOT declared here. It lives in `@/lib/admin/parse-view` (#476), the
 * single, client-safe home shared by both parse routes and `ParseRunner`, so the
 * producer and the three consumers cannot silently disagree about the shape. This
 * module produces one; it does not get to define one.
 */

/**
 * Why a parse did not run. A stable discriminant, never the human prose — the admin
 * UI's `messageFor` branches on these, and prose gets reworded.
 */
export type ParseRefusalCode =
  | "execution_unavailable"
  | "execution_unfinished"
  | "waiting_capacity"
  | "budget_hold"
  | "provider_hold"
  | "needs_review"
  | "admission_unavailable"
  | "disabled"
  | "not_configured"
  | "not_found"
  | "index_out_of_range"
  | "read_failed"
  | "already_reconciled"
  | "manifest_changed"
  | "prompt_unavailable"
  | "audit_unavailable";

/**
 * `& AuditActor` rather than independently-optional `actor`/`systemActor` fields:
 * this type's whole reason to exist is being relayed straight through to
 * `logAdminAction` (this function never decides who is ENTITLED to run — that stays
 * with the caller's own gate), so it shares `AuditEntry`'s own actor/systemActor
 * invariant instead of re-declaring a looser one that would let the forbidden
 * `{ actor: Profile, systemActor: true }` combination back in between here and
 * there.
 */
export type ParseFileInput = {
  batchId: string;
  admissionId?: string;
  signal?: AbortSignal;
  /**
   * Which file of the batch to transcribe. A NON-NEGATIVE INTEGER — checked rather
   * than assumed, because `batch.files[index]` yields `undefined` for anything else
   * and would throw a TypeError instead of refusing.
   */
  index: number;
  /** Re-send a file that already reconciled. Never inferred — see the header. */
  force: boolean;
  testRun?: {
    id: string;
    expectedDocument: {
      id: string;
      sha256: string;
      path: string;
      mimeType: string;
      sourceType: StatementSourceType;
    };
    getSignedUrl: (path: string) => Promise<string | null>;
    onRequestPrepared: (snapshot: RequestSnapshot) => Promise<boolean>;
    onModelResponse?: (rawResponse: string) => Promise<boolean>;
  };
} & AuditActor;

export type ParseFileResult =
  | { kind: "ok"; report: FileReport }
  /**
   * `status` travels with the code so the admin route stays a pure mapping: the HTTP
   * meaning of each refusal is decided once, here, next to the reasoning for it.
   */
  | {
      kind: "refused";
      code: ParseRefusalCode;
      status: number;
      /** Human detail, when there is something a code cannot carry (a bad index). */
      message?: string;
    };

/**
 * Validate the model's raw text for ONE family and reconcile it on that family's own
 * gate, recording a `parsed_statements` row either way.
 *
 * Generic over the statement/recon-code types so this one function serves both the
 * bank and credit-card branches in `runParseFile` — the ONLY difference between a bank
 * file and a card file downstream of the transport is exactly the pair of functions
 * (`parse`, `reconcile`) passed in here, chosen from the same `sourceType` value that
 * already chose which transport door sent the file. That is the mechanism that makes
 * the four things — door, parser, gate, recorded `sourceType` — impossible to
 * disagree: they are read off ONE variable at ONE call site (see `runParseFile`
 * below), never re-derived separately for storage.
 *
 * A `source_mismatch` refusal from `parseCardStatementResponse` (the model reporting
 * a different document kind than the drop zone promised) is just another
 * `parse.ok === false` here — it surfaces through the ordinary `invalid_response`
 * path below and is NEVER caught and retried against the other family's parser. A
 * silent re-route is exactly how the wrong arithmetic identity would get applied.
 */
async function parseAndReconcile<
  TStatement extends ParsedBankStatement | ParsedCardStatement,
  TCode extends string,
>(args: {
  sourceType: StatementSourceType;
  raw: string;
  parse: (raw: string) => ParseResult<TStatement>;
  reconcile: (statement: TStatement) => ReconOutcome<TStatement, TCode>;
  fail: (reconCode: string, detail: string) => Promise<FileReport>;
  filePath: string;
  batchId: string;
  leadId: string | null;
  usage: { inputTokens: number; outputTokens: number };
  promptText: string;
  testRunId?: string;
  bankParseExecutionId?: string;
}): Promise<FileReport> {
  const parsed = args.parse(args.raw);
  if (!parsed.ok) {
    const reconCode = parsed.error.startsWith("source_mismatch:")
      ? "source_mismatch"
      : parsed.error.startsWith("unsupported_currency:")
        ? "unsupported_currency"
        : "invalid_response";
    return args.fail(reconCode, parsed.error);
  }

  const outcome = args.reconcile(parsed.value);
  if (outcome.status === "unreconciled") {
    const first = outcome.issues[0];
    const reconCode = first?.code ?? null;
    const detail = first?.detail ?? null;
    const stored = await recordParsedStatement({
      batchId: args.batchId,
      leadId: args.leadId,
      filePath: args.filePath,
      outcome: "failed",
      reconCode,
      sourceType: args.sourceType,
      detail,
      parsed: outcome.statement,
      model: PARSE_MODEL,
      usage: args.usage,
      promptText: args.promptText,
      testRunId: args.testRunId,
      ...(args.bankParseExecutionId
        ? { bankParseExecutionId: args.bankParseExecutionId }
        : {}),
    });
    return {
      path: args.filePath,
      outcome: "failed",
      reconCode,
      detail,
      stored,
    };
  }

  const stored = await recordParsedStatement({
    batchId: args.batchId,
    leadId: args.leadId,
    filePath: args.filePath,
    outcome: "reconciled",
    reconCode: null,
    sourceType: args.sourceType,
    detail: null,
    parsed: outcome.statement,
    model: PARSE_MODEL,
    usage: args.usage,
    promptText: args.promptText,
    testRunId: args.testRunId,
    ...(args.bankParseExecutionId
      ? { bankParseExecutionId: args.bankParseExecutionId }
      : {}),
  });

  return {
    path: args.filePath,
    outcome: "reconciled",
    reconCode: null,
    detail: null,
    stored,
  };
}

/**
 * ONE LITERAL BINDING PER DOCUMENT FAMILY — the transport door, the parser, the
 * gate, and the `sourceType` to record, all four written together in a SINGLE
 * object literal per family.
 *
 * This is what the earlier draft of this dispatch got only half right. Reading
 * `sourceType` once and branching on it (the mechanism `runParseFile` already
 * used) type-checks the parser↔gate pairing — `parseAndReconcile`'s generic
 * constraint makes handing it a mismatched pair a compile error. But writing the
 * transport-door choice and the recorded-`sourceType` choice as SEPARATE
 * `sourceType === "credit_card" ? … : …` expressions left both of those
 * un-checked: nothing stops one such expression being edited (or mutated) without
 * the other, and it still compiles, because they are independent ternaries that
 * merely happen to test the same condition. Collapsing all four into ONE literal
 * per family removes the independent edit points: there is exactly one place
 * that names "bank"'s transport, parser, gate and recorded label, and one place
 * for "credit_card"'s.
 *
 * `send`'s signature (`SendInput` → `Promise<TransportResult>`) is IDENTICAL
 * across every transport door in lib/anthropic/parse-statement.ts, so
 * `PARSE_FAMILY[sourceType].send` type-checks even while `sourceType` is still
 * the unnarrowed `StatementSourceType` union — TypeScript collapses the two
 * (structurally identical) `send` types into one. `parse` and `reconcile` are
 * NOT shared — each family's statement type differs — so `runParseFile` narrows
 * on `family.sourceType` (the same discriminant recorded here) before reading
 * either of those two fields; see the comment at that narrowing point.
 *
 * ⚠️ THIS TABLE IS A LOCALITY IMPROVEMENT, NOT A TYPE-SAFETY ONE — do not read
 * (or write) a comment implying otherwise. Only the parser↔gate pairing is
 * compile-enforced, via `parseAndReconcile`'s generic constraint: handing it a
 * mismatched `parse`/`reconcile` pair is a compile error. `send` and
 * `sourceType` are NOT — proven by mutation: swapping the two `send` functions
 * between the getters below, and separately swapping the two `sourceType`
 * literals, both leave `npx tsc --noEmit` clean. `send`'s signature is
 * identical across every door (that is WHY `family.send` type-checks pre-
 * narrowing, per the paragraph above), and `sourceType: StatementSourceType`
 * is a plain, unconstrained field with nothing tying its literal to
 * `TStatement`. So a "bank" getter that wrongly held `sendCardStatementForParse`,
 * or a "credit_card" getter that wrongly recorded `sourceType: "bank"`, would
 * compile without complaint. What this table actually buys is REDUCING THE
 * NUMBER OF PLACES a wrong edit could be made to one literal per family,
 * instead of leaving `send`'s and `sourceType`'s choices as separate,
 * independently-editable ternaries with no structural link to the parser/gate
 * choice or to each other. Both of those two axes remain covered by TESTS
 * only — see the "family dispatch" describe block in pipeline.test.ts.
 *
 * EACH ENTRY IS A GETTER, NOT A PLAIN PROPERTY — deliberately, not for style. A
 * plain-property literal evaluates BOTH entries' function references as soon as
 * this module loads (or, if built inside `runParseFile`, on every call), which
 * touches `sendCardStatementForParse` even for a request that only ever uses the
 * bank family. A test that mocks `@/lib/anthropic/parse-statement` and only
 * stubs the bank export (a bank-only test has no reason to know about the card
 * one) then fails to import this module at all — not a wrong answer, a crash
 * before any test body runs. A getter defers evaluating its own body until that
 * specific key is actually read, so `PARSE_FAMILY.credit_card` — and the
 * `sendCardStatementForParse` reference inside it — is never touched by a call
 * that only ever resolves to `PARSE_FAMILY.bank`.
 */
const PARSE_FAMILY = {
  get bank() {
    return {
      sourceType: "bank" as const,
      send: sendStatementForParse,
      parse: parseBankStatementResponse,
      reconcile: reconcileBankStatement,
    };
  },
  get credit_card() {
    return {
      sourceType: "credit_card" as const,
      send: sendCardStatementForParse,
      parse: parseCardStatementResponse,
      reconcile: reconcileCardStatement,
    };
  },
};

/**
 * Transcribe the file at `index` in `batchId`, or refuse.
 *
 * Order is the contract: re-send guard → signed URL → fetch bytes → audit → transmit.
 * Every one of those positions is argued for below.
 *
 * ---------------------------------------------------------------------------
 * WHY ONE FILE PER CALL, NOT A WHOLE BATCH
 * ---------------------------------------------------------------------------
 * MAX_BANK_STATEMENT_FILES is 13 (a full tax year, which touches April twice), so a
 * full-year batch is the DESIGN CASE, not an edge case, and the same argument holds a
 * file larger either way. The admin route used to loop over every file in a batch
 * inside one request: twelve sequential Opus 5 calls at `effort: "high"` with thinking
 * on cannot finish inside Cloudflare's ~100s origin Worker timeout. The old header
 * argued that timeout is why a *customer* cannot run this synchronously — the edge does
 * not care who is calling, so a full admin batch 524'd for exactly the same reason.
 *
 * On a mid-loop 524 the rows already written PERSISTED, the admin got no report at
 * all, and a naive retry re-sent EVERY already-parsed file to a third-party processor,
 * because recordParsedStatement appends unconditionally. Splitting the work per file
 * removes all three problems at once: one file per call cannot itself exceed the
 * timeout the way twelve in sequence could, a failure here reports on exactly the one
 * file it concerns, and a caller only ever needs to retry the specific index that
 * didn't land — see the sibling `POST .../chain` route, which reports which files still
 * have no row so a driving loop knows what's left.
 *
 * The batch-wide chain check (each statement's closing balance joining the next one's
 * opening balance) lives entirely in that sibling route — it is meaningless over
 * anything less than the complete set, so it has no place in a per-file call.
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
 * withholding it. So this logs BEFORE it transmits, and records a follow-up
 * `failed` row if the send then fails. A trail that occasionally over-reports an
 * attempt is the right trade when the alternative is a silent, irreversible
 * disclosure.
 *
 * It is fail-closed for the same reason as the three credential routes: no audit
 * row, no transmission. The case is stronger here — file-url logs a staff member
 * reading a document they are entitled to read; this logs financial data leaving
 * the system boundary entirely.
 *
 * ---------------------------------------------------------------------------
 * IT REFUSES TO RE-SEND A FILE THAT ALREADY RECONCILED.
 * ---------------------------------------------------------------------------
 * Retrying a failure is the obvious intent of a driving loop. Re-sending a statement
 * that already reconciled is a fresh, irreversible disclosure with nothing to gain, so
 * it takes an explicit `force: true` — which the admin UI only sends behind a confirm
 * that names the cost. The guard is HERE rather than in the UI because the UI is one
 * caller among several (curl still works, two browser tabs are two callers, and a
 * background runner is another), and what it would bypass is a customer's financial
 * data leaving the system boundary.
 *
 * IMPORTANT: never log file contents or any transcribed figure.
 */
export async function runParseFile(
  input: ParseFileInput,
): Promise<ParseFileResult> {
  const { batchId, index, force, actor, systemActor, testRun } = input;

  /**
   * The actor pair, narrowed ONCE and relayed as a unit.
   *
   * `AuditActor` is a discriminated union precisely so `{ actor: Profile,
   * systemActor: true }` cannot be built — that pair writes the system label over a
   * real person's email while `actor_id` still carries their uuid, i.e. a compliance
   * record attributing a human's action to the system. Spreading two independently
   * typed fields into each log call throws that correlation away at every site, so
   * the pair is rebuilt here and spread as `...who`.
   */
  const who: AuditActor = actor
    ? { actor }
    : systemActor
      ? { actor: null, systemActor: true }
      : { actor: null };

  // The transport's own gate, separate from the dashboard's. While off, no document can
  // be transmitted however this is reached — including by a background runner, which is
  // why it is read here and not left to the admin route alone. That route also reads it
  // before parsing the body, so the endpoint effectively does not exist while off; this
  // check is what makes the same true of every non-HTTP caller.
  if (!(AI_PARSE_ENABLED || isAiParseEnabled())) {
    return { kind: "refused", code: "disabled", status: 404 };
  }

  const apiKey = readEnv("ANTHROPIC_API_KEY");
  if (!apiKey) {
    return { kind: "refused", code: "not_configured", status: 503 };
  }

  const store = getBankStatementStore();
  const batchRead = await store.readBatch(batchId);
  if (batchRead.kind === "unreadable") {
    return { kind: "refused", code: "read_failed", status: 503 };
  }
  if (batchRead.kind === "absent") {
    return { kind: "refused", code: "not_found", status: 404 };
  }
  const batch = batchRead.batch;

  // A NEGATIVE OR FRACTIONAL INDEX CANNOT SELECT A FILE, and has to refuse rather
  // than reach `batch.files[index]` below — which yields `undefined` and throws a
  // TypeError at the first `file.path`, after the batch has already been read. The
  // admin route's `readIndex` rejects these before they ever get here, so that caller
  // is belt-and-braces; a background caller is not, because this module is the shared
  // entry point and `ParseFileInput.index` is only a documented precondition until
  // something checks it. Same code as out-of-range: both mean "that index does not
  // name a file in this batch", and a second code would give the admin UI's
  // `messageFor` a branch with nothing different to say.
  if (!Number.isInteger(index) || index < 0) {
    return {
      kind: "refused",
      code: "index_out_of_range",
      status: 400,
      message: `index ${index} is not a file position`,
    };
  }

  if (index >= batch.files.length) {
    return {
      kind: "refused",
      code: "index_out_of_range",
      status: 400,
      message: `index ${index} is out of range for a ${batch.files.length}-file batch`,
    };
  }

  const file = batch.files[index];
  if (
    testRun &&
    (file.id !== testRun.expectedDocument.id ||
      file.sha256 !== testRun.expectedDocument.sha256 ||
      file.path !== testRun.expectedDocument.path ||
      file.type !== testRun.expectedDocument.mimeType ||
      (file.sourceType ?? "bank") !== testRun.expectedDocument.sourceType)
  )
    return { kind: "refused", code: "manifest_changed", status: 409 };

  // ---------------------------------------------------------------------------
  // THE ONE VALUE THAT SELECTS TRANSPORT DOOR, PARSER, GATE AND RECORDED sourceType.
  // ---------------------------------------------------------------------------
  // A card statement reconciles on an IDENTITY INVERTED relative to a bank one (see
  // types.ts's warning on ParsedCardTransaction), so all four of those must agree —
  // a card file transcribed with the card prompt but reconciled on the bank gate is
  // the same defect arriving by a different route. Reading `sourceType` exactly once
  // here, and dispatching everything below from this one binding, is what makes that
  // impossible: `?? "bank"` matches `fileMetadata`'s own default in
  // lib/bank-statements/store.ts for the two doors that never set it.
  const sourceType: StatementSourceType = file.sourceType ?? "bank";

  // ---------------------------------------------------------------------------
  // DO NOT RE-SEND A FILE THAT ALREADY RECONCILED.
  // ---------------------------------------------------------------------------
  // This runs BEFORE the signed URL, the audit row and the transmission, because the
  // thing being prevented is an irreversible disclosure. The rule lives in the shared
  // summariser, so this function, the chain route and the admin UI reach the same verdict.
  const rows = await getParsedStatementsForBatch(batchId, testRun?.id);
  if (rows === null) {
    // A read FAILURE, distinct from "no rows yet". Treating the two alike would let a
    // transient DB blip authorise re-transmitting a file that already parsed. This does
    // block a FIRST parse during an outage — the right direction: a refusal costs a
    // retry, a wrong transmission cannot be recalled.
    return { kind: "refused", code: "read_failed", status: 503 };
  }
  const statuses = summarizeParsedFiles(
    batch.files.map((f) => f.path ?? null),
    rows,
  );
  if (
    (statuses[index]?.kind === "reconciled" ||
      statuses[index]?.kind === "running_balances_verified") &&
    !force
  ) {
    // Best-effort, deliberately NOT fail-closed: a refusal discloses nothing, so
    // withholding it protects nothing. The transmission path below still fails closed.
    await logAdminAction({
      action: "statements_parsed",
      ...who,
      subjectType: "file",
      subjectId: testRun
        ? testRun.expectedDocument.id
        : `bank-statements/${file.path}`,
      leadId: batch.leadId,
      outcome: "denied",
      metadata: { model: PARSE_MODEL },
    });
    return { kind: "refused", code: "already_reconciled", status: 409 };
  }

  const execution =
    !testRun && sourceType === "bank"
      ? await beginBankParseExecution({
          batchId,
          documentId: file.id,
          sha256: file.sha256,
        })
      : null;
  if (!testRun && sourceType === "bank" && !execution)
    return { kind: "refused", code: "execution_unavailable", status: 503 };

  const perform = async (): Promise<ParseFileResult> => {
    // One URL for the one file being sent — see BankStatementStore.createSignedUrl for why
    // this takes an index rather than a path.
    const url = testRun
      ? await testRun.getSignedUrl(file.path)
      : await store.createSignedUrl(batchId, index);

    let promptText: string | null = null;
    /** Record and report a failure for the requested file. */
    const fail = async (
      reconCode: string,
      detail: string,
    ): Promise<FileReport> => {
      const stored = await recordParsedStatement({
        batchId,
        leadId: batch.leadId,
        filePath: file.path,
        outcome: "failed",
        reconCode,
        // The SAME sourceType that chose the transport door below — see the comment
        // above its declaration. Never re-derived here.
        sourceType,
        detail,
        parsed: null,
        model: PARSE_MODEL,
        usage: null,
        promptText,
        testRunId: testRun?.id,
        ...(execution ? { bankParseExecutionId: execution.id } : {}),
      });
      return { path: file.path, outcome: "failed", reconCode, detail, stored };
    };

    if (!url) {
      return {
        kind: "ok",
        report: await fail(
          "file_unavailable",
          "Could not read the stored file.",
        ),
      };
    }

    const response = await fetch(url);
    if (!response.ok) {
      return {
        kind: "ok",
        report: await fail(
          "file_unavailable",
          "Could not read the stored file.",
        ),
      };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (
      testRun &&
      (await sha256Bytes(bytes)) !== testRun.expectedDocument.sha256
    )
      return {
        kind: "ok",
        report: await fail("manifest_changed", "Stored document bytes changed"),
      };

    const promptKind =
      sourceType === "credit_card" ? "card_parse" : "bank_parse";
    const promptVersion = testRun
      ? await resolveTestPromptVersion(promptKind, testRun.id)
      : await resolveLivePromptVersion(promptKind, batchId);
    if (!promptVersion) {
      return {
        kind: "ok",
        report: await fail(
          "prompt_unavailable",
          "Pinned AI prompt unavailable",
        ),
      };
    }
    if (
      execution &&
      (promptVersion.id !== execution.promptVersionId ||
        promptVersion.contentSha256 !== execution.promptSha256)
    ) {
      return { kind: "refused", code: "prompt_unavailable", status: 503 };
    }
    promptText = promptVersion.text;

    // Log BEFORE transmitting, and fail closed. See the header.
    const recorded = await logAdminAction({
      action: "statements_parsed",
      ...who,
      subjectType: "file",
      subjectId: testRun
        ? testRun.expectedDocument.id
        : `bank-statements/${file.path}`,
      leadId: batch.leadId,
      // Metadata: size, type, model, sourceType. NEVER contents or a transcribed
      // figure. sourceType is the document FAMILY (e.g. "bank"/"credit_card"), not
      // a figure — recording it is what lets admin_audit_log say which prompt a
      // file was sent under, on a change whose entire subject is which door was
      // used.
      metadata: {
        bytes: file.size,
        mime: file.type,
        model: PARSE_MODEL,
        sourceType,
        ...(testRun ? { testRunId: testRun.id } : {}),
      },
    });
    if (!recorded) {
      console.error(
        "[audit] statement parse withheld: audit row could not be written",
        { actor: actor?.email ?? null, path: file.path },
      );
      return { kind: "refused", code: "audit_unavailable", status: 503 };
    }

    // ONE lookup binds transport door, parser, gate and recorded sourceType — see
    // PARSE_FAMILY's own doc comment for why this replaced two independent
    // `sourceType === "credit_card" ? … : …` expressions. `family.send` type-checks
    // here even though `sourceType` (and so `family`) is not yet narrowed, because
    // every transport door shares the same `SendInput → Promise<TransportResult>`
    // shape.
    const family = PARSE_FAMILY[sourceType];
    const sent = await family.send({
      signal: input.signal,
      costContext: batch.leadId
        ? {
            leadId: batch.leadId,
            batchId,
            documentId: file.id,
            testRunId: testRun?.id,
            ...(execution ? { bankParseExecutionId: execution.id } : {}),
            admissionId: input.admissionId,
          }
        : undefined,
      bytes,
      mime: file.type,
      apiKey,
      promptVersion,
      onRequestPrepared: testRun?.onRequestPrepared,
      document: {
        id: file.id ?? "",
        name: file.name,
        mime: file.type,
        sizeBytes: bytes.byteLength,
        sha256: file.sha256 ?? "",
      },
    });
    if (!sent.ok) {
      if (sent.admissionOutcome)
        return {
          kind: "refused",
          code:
            sent.admissionOutcome === "unavailable"
              ? "admission_unavailable"
              : sent.admissionOutcome,
          status: sent.admissionOutcome === "needs_review" ? 409 : 503,
        };
      await logAdminAction({
        action: "statements_parsed",
        ...who,
        subjectType: "file",
        subjectId: testRun
          ? testRun.expectedDocument.id
          : `bank-statements/${file.path}`,
        leadId: batch.leadId,
        outcome: "failed",
        // sourceType, so admin_audit_log can say which door a failed attempt used
        // — see the equivalent metadata on the pre-transmit row above.
        metadata: {
          model: PARSE_MODEL,
          sourceType,
          ...(testRun ? { testRunId: testRun.id } : {}),
        },
      });
      return { kind: "ok", report: await fail("transport_failed", sent.error) };
    }
    if (testRun?.onModelResponse && !(await testRun.onModelResponse(sent.text)))
      return {
        kind: "ok",
        report: await fail(
          "evidence_failed",
          "Test response evidence could not be saved",
        ),
      };

    // `family.parse`/`family.reconcile` are NOT shared across families (each
    // family's statement type differs), so — unlike `family.send` above — reading
    // them needs `family` narrowed first. Narrowing on `family.sourceType` (the
    // SAME discriminant PARSE_FAMILY recorded for this entry) rather than the
    // outer `sourceType` variable makes it visible that this is the identical
    // binding `send` just used, not a second, independently-drivable decision.
    //
    // A card response whose `parseCardStatementResponse` reports `source_mismatch`
    // (the model read a different document kind than the drop zone promised) fails
    // here as an ordinary invalid_response — never caught and retried against the
    // bank parser, which is exactly the silent re-route this dispatch exists to
    // rule out. The bank side now carries the mirror-image check (see
    // parseBankStatementResponse's own `documentKind` handling) for a card
    // statement mis-filed in the BANK zone. See parseAndReconcile's own doc
    // comment for the rest of this argument.
    const report =
      family.sourceType === "credit_card"
        ? await parseAndReconcile({
            sourceType: family.sourceType,
            raw: sent.text,
            parse: family.parse,
            reconcile: family.reconcile,
            fail,
            filePath: file.path,
            batchId,
            leadId: batch.leadId,
            usage: sent.usage,
            promptText: promptVersion.text,
            testRunId: testRun?.id,
            ...(execution ? { bankParseExecutionId: execution.id } : {}),
          })
        : await parseAndReconcile({
            sourceType: family.sourceType,
            raw: sent.text,
            parse: family.parse,
            reconcile: family.reconcile,
            fail,
            filePath: file.path,
            batchId,
            leadId: batch.leadId,
            usage: sent.usage,
            promptText: promptVersion.text,
            testRunId: testRun?.id,
            ...(execution ? { bankParseExecutionId: execution.id } : {}),
          });

    return { kind: "ok", report };
  };
  let result: ParseFileResult;
  try {
    result = await perform();
  } catch (error) {
    if (execution) await finishBankParseExecution(execution.id);
    throw error;
  }
  if (execution && !(await finishBankParseExecution(execution.id)))
    return { kind: "refused", code: "execution_unfinished", status: 503 };
  return result;
}

/** Report handed back on a successful categorise run. */
export interface CategorizeReport {
  batchId: string;
  merchants: number;
  proposed: number;
  /**
   * Merchants the classifier read as private or household spending. Reviewed
   * against the first real batch: this is the number that says whether the
   * classifier is reaching for the exclusion sensibly or over-eagerly.
   */
  personal: number;
  unplaceable: number;
  neverAllowable: number;
  /**
   * Whether the proposal rows were actually written — see recordProposals.
   * False means the work happened — and the narratives WERE transmitted — but
   * nothing persisted. Reporting the outcome without this would be a success
   * claim with no row behind it.
   */
  stored: boolean;
}

/**
 * Why a categorise did not run. A stable discriminant, never the human prose — an
 * ops alert names these, and prose gets reworded.
 */
export type CategorizeRefusalCode =
  | "disabled"
  | "not_configured"
  | "not_found"
  | "lead_missing_tax_year"
  | "lead_read_failed"
  | "read_failed"
  | "batch_incomplete"
  | "batch_unchained"
  | "batch_period_unreadable"
  | "no_money_out"
  | "proposals_read_failed"
  | "already_categorised"
  | "manifest_changed"
  | "prompt_unavailable"
  | "audit_unavailable"
  | "transport_failed"
  | "invalid_response"
  | "evidence_failed";

/**
 * `& AuditActor` for the same reason as `ParseFileInput` above — see its doc comment
 * for the argument. Independently-optional `actor`/`systemActor` fields would let the
 * forbidden `{ actor: Profile, systemActor: true }` pair form between a caller and
 * `logAdminAction`, which is the combination that writes the system label over a real
 * person's email.
 */
export type CategorizeInput = {
  batchId: string;
  admissionId?: string;
  categoryReviewAuditId?: string;
  /** Re-send a batch that was already categorised. Never inferred. */
  force: boolean;
  testRun?: {
    id: string;
    expectedDocumentIds: string[];
    onRequestPrepared: (snapshot: RequestSnapshot) => Promise<boolean>;
    onModelResponse?: (rawResponse: string) => Promise<boolean>;
  };
} & AuditActor;

export type CategorizeResult =
  | { kind: "ok"; report: CategorizeReport }
  /**
   * `status` travels with the code so the admin route stays a pure mapping: the HTTP
   * meaning of each refusal is decided once, here, next to the reasoning for it.
   */
  | {
      kind: "refused";
      code: CategorizeRefusalCode;
      status: number;
      /**
       * Extra fields the code cannot carry, spread into the route's error body. Only
       * `batch_incomplete` uses one today (`reconciled`/`files`, which tell an
       * operator whether to chase a missing statement or a failed parse). Never a
       * merchant key, a narrative or an amount.
       */
      detail?: Record<string, unknown>;
    };

/**
 * Classify one batch's money-out lines into Aaron's HMRC expense categories, or refuse.
 *
 * The numbered steps below are the contract. Steps 1 and 3 — the admin gate and body
 * validation — stay in the route; the numbering is KEPT rather than closed up, so each
 * comment still matches the argument it was written for.
 *
 * ---------------------------------------------------------------------------
 * WHY ONE REQUEST PER BATCH, THE OPPOSITE OF THE PARSE PATH.
 * ---------------------------------------------------------------------------
 * Parse splits per file because twelve sequential Opus calls cannot finish inside
 * Cloudflare's ~100s origin timeout. Categorise is ONE call over the merged group
 * list for the whole year, so it both fits comfortably and is the only granularity
 * at which grouping is correct: a merchant's spend is spread across statements, so
 * grouping per file would split one merchant into twelve unrelated questions.
 *
 * ---------------------------------------------------------------------------
 * WHY AN UNPARSED BATCH IS REFUSED (409 batch_incomplete), AND WHY A RECONCILED
 * PARTIAL BANK BATCH CAN BE CATEGORISED.
 * ---------------------------------------------------------------------------
 * Categorisation uses the lines that were read and reconciled. A gap between bank
 * statement periods is partial coverage, not an arithmetic failure; coverage
 * surfaces must keep the uncovered tax-year periods visible. A read FAILURE is
 * still 503 read_failed —
 * distinct from "no rows yet", because collapsing the two could let a transient
 * blip authorise re-transmitting data already stored.
 *
 * The shared grouping verdict still refuses overlapping statements: the same
 * statement uploaded twice under different filenames reconciles twice, and
 * `groupCandidates` has no dedup. Adjacent statements must also join balances.
 * Those integrity failures remain 409 batch_unchained; a date gap alone does not.
 *
 * A batch of ONE whose period dates could not be read takes its own code, 409
 * batch_period_unreadable: it is refused for the same conservative reason (nothing
 * proves that statement covers the year), but no join failed and none could, so
 * the missing-month message would be a false lead.
 *
 * ---------------------------------------------------------------------------
 * WHY A SUPERSEDED BATCH IS NO LONGER REFUSED (the removed 409 batch_superseded).
 * ---------------------------------------------------------------------------
 * ⚠️ THIS GUARD EXISTED AND WAS REMOVED ON PURPOSE (16 Sep 2026). It sounds
 * sensible, so without this note the next reader would helpfully add it back.
 *
 * It used to refuse any batch that was not `listBatchIdsForLead(leadId)[0]`, and
 * its reasoning was: the customer-facing read takes the NEWEST batch only
 * (`loadCaseProposals`), so categorising an older one transmits every merchant
 * narrative to Anthropic — irreversibly, audited and chargeable — for a set of
 * proposals no screen will ever read.
 *
 * ⛔ THAT PREMISE IS GONE. `loadCaseProposals` now merges EVERY batch a lead has
 * sent, because one submit posts ONE BATCH PER ACCOUNT and taking only the newest
 * silently dropped every account but the last. Every batch's proposals are now
 * read, so there is no pointless disclosure left to prevent.
 *
 * AND THE GUARD HAD BECOME THE BUG. Every batch insert kicks off its own pipeline
 * (`saveBatch` -> `kickOffStatementPipeline`), and categorisation happens long
 * after parsing, so on a two-account submit the first account reached this step
 * when the second was already newest. It was refused every time: not a race, the
 * deterministic outcome of every multi-account submit. Its spend became groups
 * with no proposals behind them, which `summarizeProposals` reports as missing
 * merchant keys. The subbie could see the payments and could never be asked about
 * them.
 *
 * What has NOT changed: this still refuses on an unreconciled or unchained batch,
 * on an unreadable period, on a missing tax year, and on a failed audit write.
 * Only the position of the batch in the lead's own list stopped mattering.
 *
 * ---------------------------------------------------------------------------
 * WHY THE AUDIT ROW IS WRITTEN BEFORE THE TRANSMISSION, AND FAILS CLOSED.
 * ---------------------------------------------------------------------------
 * Same reasoning as the parse path: the transmission IS the disclosure and cannot
 * be recalled, so no audit row means no transmission. This one is a NARRATIVE
 * disclosure (customer transaction descriptions), a separate action
 * (categorise_proposed) from statements_parsed's document disclosure — enabling
 * one flag must never imply the other is safe to transmit under.
 *
 * ---------------------------------------------------------------------------
 * WHY A MISSING TAX YEAR IS A REFUSAL (409 lead_missing_tax_year), NEVER A DEFAULT.
 * ---------------------------------------------------------------------------
 * A subbie can claim four years back and the UI never displays the year, so a
 * guessed year would be an invisible misattribution on every proposal row this
 * batch produces. This refuses rather than guessing.
 *
 * That gap is now closed at the source — `leads.tax_year` is NOT NULL as of
 * 20260812120000, mandatory at capture, and backfilled for the historical
 * cohort/Meta-import rows that lacked one. The refusal is KEPT anyway, and not as
 * dead code: this reads the year through `fetchById` (untyped
 * `Record<string, unknown>`), so nothing between the column and here re-checks it,
 * and a batch whose `leadId` is null still has no year to read. Belt and braces on
 * a value that decides which year's rules a proposal was made under.
 *
 * DEVIATION FROM THE PLAN: the plan/brief named `getLeadStore` (from
 * lib/leads/store.ts) as the way to read the lead's tax year. That store exposes
 * only `save()` — it is the CUSTOMER capture seam (POST /api/leads), deliberately
 * narrow so every capture call site never branches on Supabase-vs-stub. Widening
 * it to serve an internal admin reader would give every capture call site a
 * method it has no use for. Every other admin surface reads `leads` through
 * `lib/admin/data.ts` (see lib/admin/lead-detail.ts:129's `fetchById("leads", id,
 * "*")`), so this does the same. `fetchById` THROWS on a Supabase error
 * rather than distinguishing "not found" from "read failed" the way
 * getParsedStatementsForBatch/getProposalsForBatch do, so it is wrapped below and
 * given its own discriminant (503 lead_read_failed) rather than surfacing as an
 * unhandled 500 among a set of otherwise deliberate error codes.
 *
 * KNOWN LIMIT: the step-9 "already attempted" guard is unlocked, same as the
 * parse path's equivalent (see .claude/rules/document-intake.md). Two admin
 * tabs can both pass it before either has written a row, and both will
 * transmit. Recorded as a known limit rather than fixed here.
 *
 * IMPORTANT: never log a merchant key, a transaction narrative, or an amount.
 */
export async function runCategorize(
  input: CategorizeInput,
): Promise<CategorizeResult> {
  const { batchId, force, actor, systemActor, testRun } = input;

  /**
   * The actor pair, narrowed ONCE and relayed as a unit.
   *
   * `AuditActor` is a discriminated union precisely so `{ actor: Profile,
   * systemActor: true }` cannot be built — that pair writes the system label over a
   * real person's email while `actor_id` still carries their uuid, i.e. a compliance
   * record attributing a human's action to the system. Spreading two independently
   * typed fields into each log call throws that correlation away at every site, so
   * the pair is rebuilt here and spread as `...who`.
   */
  const who: AuditActor = actor
    ? { actor }
    : systemActor
      ? { actor: null, systemActor: true }
      : { actor: null };

  // Step 2: the transport's own gate, separate from the dashboard's AND from
  // AI_PARSE_ENABLED — enabling parse must never silently enable this second,
  // distinct disclosure. Then the taxonomy sign-off: every proposal is expressed
  // in Aaron's categories, so proposing against an unsigned taxonomy would
  // generate regulated assertions we cannot stand behind (matches the questions
  // page's own gate).
  //
  // Both read HERE and not left to the admin route alone, so a background runner
  // inherits them rather than having to remember them. They share ONE refusal code
  // because they share one meaning to a caller — "this does not run here" — and the
  // route maps it to the same bare 404 either way; which of the two is shut is an
  // operator question answered by the config, never by the response.
  if (!(EXPENSE_CATEGORIZE_ENABLED || isExpenseCategorizeEnabled())) {
    return { kind: "refused", code: "disabled", status: 404 };
  }
  if (!EXPENSE_TAXONOMY_SIGNED_OFF) {
    return { kind: "refused", code: "disabled", status: 404 };
  }

  // Step 4: the transport's credential.
  const apiKey = readEnv("ANTHROPIC_API_KEY");
  if (!apiKey) {
    return { kind: "refused", code: "not_configured", status: 503 };
  }

  // Step 5: the batch itself.
  const store = getBankStatementStore();
  const batch = await store.getBatch(batchId);
  if (!batch) {
    return { kind: "refused", code: "not_found", status: 404 };
  }
  if (
    testRun &&
    (batch.files.length !== testRun.expectedDocumentIds.length ||
      batch.files.some(
        (file, index) => file.id !== testRun.expectedDocumentIds[index],
      ))
  )
    return { kind: "refused", code: "manifest_changed", status: 409 };

  // Step 6: the lead's tax year, never defaulted. A batch with no lead cannot
  // have a tax year, so it takes the same refusal — no separate code, and no
  // fetchById call with a null id.
  if (!batch.leadId) {
    return { kind: "refused", code: "lead_missing_tax_year", status: 409 };
  }
  // There is deliberately no "is this the lead's newest batch?" step here any
  // more. See WHY A SUPERSEDED BATCH IS NO LONGER REFUSED, above.

  let leadRow: Record<string, unknown> | null;
  try {
    leadRow = await fetchById("leads", batch.leadId, "tax_year");
  } catch {
    // fetchById throws on a Supabase error; caught here so this keeps one
    // error vocabulary instead of an unhandled 500. Message deliberately not
    // surfaced — it can name the table and the query.
    return { kind: "refused", code: "lead_read_failed", status: 503 };
  }
  const taxYear = (leadRow?.tax_year as string | null | undefined) ?? null;
  if (!taxYear) {
    return { kind: "refused", code: "lead_missing_tax_year", status: 409 };
  }

  // Step 7: AT LEAST ONE document family must reconcile AND chain (Task 2,
  // 15 Sep 2026 — this used to require EVERY file in the whole batch, which
  // was the bug this task fixed: one family's failure no longer refuses a
  // healthy family's chain). Lives in `assessBatchForGrouping`
  // (lib/bank-statements/parsed-status.ts, see its own doc comment for the
  // per-family rule), shared with `loadCaseProposals` and
  // `categorizeDisabledReason` so the three cannot disagree about whether a
  // customer's spend figures are complete. It RE-DERIVES reconciliation
  // rather than trusting the stored `outcome` column, and a zero-file batch
  // is reported `incomplete` rather than passing vacuously.
  const rows = await getParsedStatementsForBatch(batchId, testRun?.id);
  if (rows === null) {
    return { kind: "refused", code: "read_failed", status: 503 };
  }
  const statuses = summarizeParsedFiles(
    batch.files.map((f) => f.path ?? null),
    rows,
  );
  const bankSourceValidationIds = statuses
    .flatMap((status) =>
      status.kind === "running_balances_verified"
        ? [status.statement.bankSourceVerification.validation.id]
        : [],
    )
    .sort();
  const verdict = assessBatchForGrouping(statuses);
  if (verdict.kind === "incomplete") {
    return {
      kind: "refused",
      code: "batch_incomplete",
      status: 409,
      detail: { reconciled: verdict.reconciled, files: verdict.files },
    };
  }
  if (verdict.kind === "unchained") {
    // No detail: a chain issue's `detail` may include a balance figure, and
    // `discrepancyPence` is a figure. This function's vocabulary is closed-set
    // codes throughout; the admin batch-chain route is where an operator reads
    // which files overlap or fail an adjacent balance join.
    //
    // Two codes, because they mean different work. `batch_period_unreadable` is a
    // lone statement whose period line we could not read — there is no join to
    // fail, so telling an operator the statements do not join up sends them
    // hunting a missing month that does not exist. Still a refusal: without the
    // period we cannot prove the statement covers the year.
    return {
      kind: "refused",
      code:
        verdict.reason === "period_unreadable"
          ? "batch_period_unreadable"
          : "batch_unchained",
      status: 409,
    };
  }

  // Step 8: normalise every chain's spend lines (both families, if both were
  // uploaded) and group across the whole batch.
  const scopedLines = linesInTaxYear(
    candidateLinesForVerdict(verdict),
    taxYear,
  );
  if (scopedLines === null) {
    return { kind: "refused", code: "read_failed", status: 503 };
  }
  let groups = groupCandidates(scopedLines);
  if (groups.length === 0) {
    return { kind: "refused", code: "no_money_out", status: 409 };
  }

  // Step 9: already attempted, and not forced? Refuse — with a best-effort
  // (NOT fail-closed) denied audit row, matching the parse path's own
  // already-reconciled guard: a refusal discloses nothing, so withholding it
  // protects nothing.
  const proposalRows = await getProposalsForBatch(batchId, testRun?.id);
  if (proposalRows === null) {
    // Same "read failure, never []" contract as getParsedStatementsForBatch.
    // Not named in the brief, but required for correctness: without this
    // branch a read failure here would crash summarizeProposals rather than
    // refuse, and — worse — a transient blip would fall through as "never
    // attempted" and authorise a fresh transmission.
    return { kind: "refused", code: "proposals_read_failed", status: 503 };
  }
  const summary = summarizeProposals(groups, proposalRows);
  if (summary.attempted && !force) {
    // subjectId is `batch.leadId` (proven non-null above), NOT a fallback to
    // batchId — that fallback was dead code. batchId instead goes in metadata
    // on every row this function writes: a lead can have several batches, and
    // a denied/failed row has no categorize_proposals rows to correlate
    // against, so batchId is what makes THIS disclosure attempt identifiable.
    await logAdminAction({
      action: "categorise_proposed",
      ...who,
      subjectType: "lead",
      subjectId: batch.leadId,
      leadId: batch.leadId,
      outcome: "denied",
      metadata: { merchants: groups.length, model: CATEGORIZE_MODEL, batchId },
    });
    return { kind: "refused", code: "already_categorised", status: 409 };
  }

  // A replacement may already have copied valid unchanged proposals. Transmit
  // only the remaining merchants; a forced admin run still covers every group.
  if (!force && proposalRows.some((row) => row.reusedFromProposalId)) {
    const missing = new Set(summary.missingMerchantKeys);
    groups = groups.filter((group) => missing.has(group.merchantKey));
  }

  const promptVersion = testRun
    ? await resolveTestPromptVersion("merchant_category", testRun.id)
    : await resolveLivePromptVersion("merchant_category", batchId);
  if (!promptVersion)
    return { kind: "refused", code: "prompt_unavailable", status: 503 };

  // Step 10: audit BEFORE transmitting, and fail closed. See the doc comment.
  const recorded = await logAdminAction({
    action: "categorise_proposed",
    ...who,
    subjectType: "lead",
    subjectId: batch.leadId,
    leadId: batch.leadId,
    // Metadata: the group count, the model, and the batch id (a uuid — never
    // a merchantKey, never a narrative, never an amount). batchId is what
    // lets this row be matched to a specific disclosure when a lead has more
    // than one batch.
    metadata: {
      merchants: groups.length,
      model: CATEGORIZE_MODEL,
      batchId,
      ...(testRun ? { testRunId: testRun.id } : {}),
    },
  });
  if (!recorded) {
    console.error(
      "[audit] categorise withheld: audit row could not be written",
      { actor: actor?.email ?? null, batchId },
    );
    return { kind: "refused", code: "audit_unavailable", status: 503 };
  }

  const sent = await sendGroupsForCategorize({
    costContext: {
      leadId: batch.leadId,
      batchId,
      testRunId: testRun?.id,
      admissionId: input.admissionId,
      categoryReviewAuditId: input.categoryReviewAuditId,
    },
    groups,
    apiKey,
    promptVersion,
    onRequestPrepared: testRun?.onRequestPrepared,
  });
  if (!sent.ok) {
    if (sent.admissionOutcome)
      return {
        kind: "refused",
        code: "transport_failed",
        status: sent.admissionOutcome === "needs_review" ? 409 : 503,
      };
    // The transmission already happened (or was attempted) by the time this
    // branch runs, so the audit row above stands; this second row records that
    // the attempt failed, mirroring the parse path's failed-transport logging.
    await logAdminAction({
      action: "categorise_proposed",
      ...who,
      subjectType: "lead",
      subjectId: batch.leadId,
      leadId: batch.leadId,
      outcome: "failed",
      metadata: { merchants: groups.length, model: CATEGORIZE_MODEL, batchId },
    });
    // sent.error is deliberately DISCARDED here, not surfaced to the client or
    // logged: the transport's error strings are operator diagnostics, not
    // proven narrative-free by contract in the way a merchantKey is, and this
    // function's error vocabulary is closed-set codes throughout. An operator
    // who needs to tell a token-ceiling truncation from a network blip should
    // read the Worker's own request logs, not this response.
    return { kind: "refused", code: "transport_failed", status: 502 };
  }
  if (testRun?.onModelResponse && !(await testRun.onModelResponse(sent.text)))
    return { kind: "refused", code: "evidence_failed", status: 503 };

  // Step 11: validate the model's response against the groups it was asked
  // about. A structural failure here means the model was not answering the
  // question asked, so it fails the whole batch rather than persisting a
  // partial answer.
  const parsed = categorizeGroups(groups, sent.text);
  if (!parsed.ok) {
    await logAdminAction({
      action: "categorise_proposed",
      ...who,
      subjectType: "lead",
      subjectId: batch.leadId,
      leadId: batch.leadId,
      outcome: "failed",
      metadata: { merchants: groups.length, model: CATEGORIZE_MODEL, batchId },
    });
    return { kind: "refused", code: "invalid_response", status: 502 };
  }
  const proposals = parsed.value;
  const assignments = new Map(
    parsed.modelAssignments.map((assignment) => [
      assignment.merchantKey,
      assignment,
    ]),
  );

  // Step 12: persist one row per merchant, then report the counts.
  const rowsToStore: ProposalRow[] = proposals.map((proposal) => {
    const { group, outcome } = proposal;
    const assignment = assignments.get(group.merchantKey);
    const codeOverride =
      outcome.kind === "never_allowable"
        ? "never_allowable"
        : !assignment
          ? "missing_assignment"
          : outcome.kind === "unplaceable" && assignment.category === "personal"
            ? "low_confidence_personal"
            : outcome.kind === "unplaceable" &&
                assignment.category !== "unknown"
              ? "unrecognized_category"
              : null;
    const common = {
      batchId,
      leadId: batch.leadId,
      taxYear,
      merchantKey: group.merchantKey,
      model: CATEGORIZE_MODEL,
      usage: sent.usage,
      promptText: promptVersion.text,
      testRunId: testRun?.id,
      modelCategory: assignment?.category ?? null,
      modelConfidence: assignment?.confidence ?? null,
      modelReason: assignment?.reason ?? null,
      modelPersonalReason: assignment?.personalReason ?? null,
      codeOverride,
      ...(bankSourceValidationIds.length ? { bankSourceValidationIds } : {}),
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
    if (outcome.kind === "personal") {
      return {
        ...common,
        outcome: "personal" as const,
        // No category: `personal` is deliberately not an ExpenseCategoryId.
        category: null,
        confidence: outcome.confidence,
        reason: outcome.reason,
        // No deny-list entry fired — this is the classifier's reading, and the
        // customer confirms it. `matched` belongs to never_allowable alone.
        matched: null,
        personalReason: outcome.personalReason ?? null,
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

  const stored = await recordProposals(rowsToStore);

  return {
    kind: "ok",
    report: {
      batchId,
      merchants: groups.length,
      proposed: proposals.filter((p) => p.outcome.kind === "proposed").length,
      personal: proposals.filter((p) => p.outcome.kind === "personal").length,
      unplaceable: proposals.filter((p) => p.outcome.kind === "unplaceable")
        .length,
      neverAllowable: proposals.filter(
        (p) => p.outcome.kind === "never_allowable",
      ).length,
      stored,
    },
  };
}
