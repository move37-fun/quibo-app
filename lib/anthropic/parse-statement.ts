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

import type Anthropic from "@anthropic-ai/sdk";
import type { AiCostContext, AiStage } from "@/lib/ai-costs/types";
import type { ResolvedPromptVersion } from "@/lib/ai-testing/prompts";
import {
  assembleRequest,
  type RequestDocumentMetadata,
} from "@/lib/ai-testing/request-snapshot";
import { buildStatementBlock } from "@/lib/anthropic/document-block";
import { createTrackedMessage } from "@/lib/anthropic/tracked-message";
import {
  AiAdmissionError,
  type AiAdmissionOutcome,
} from "@/lib/pipeline/ai-transmission-guard";
import {
  BANK_RESPONSE_JSON_SCHEMA,
  CARD_RESPONSE_JSON_SCHEMA,
  CIS_RESPONSE_JSON_SCHEMA,
} from "@/lib/statement-parse/response-schema";

/** Pinned model. Opus-tier is also what a zero-data-retention org requires. */
export const PARSE_MODEL = "claude-opus-5" as const;

/**
 * Output ceiling. Opus 5's default thinking shares max_tokens with response
 * text, so bank parsing disables thinking below to leave this limit for rows.
 */
export const PARSE_MAX_TOKENS = 64000;

/**
 * Effort. Starting at the API default and swept downward empirically — this is a rare
 * case with a hard automated correctness oracle (the reconciliation gate), so if a
 * corpus of real statements still reconciles at a lower level, the cheaper setting is
 * demonstrably safe rather than merely plausible. Record the corpus when you change it.
 */
export const PARSE_EFFORT = "high" as const;
const MAX_TOKENS = PARSE_MAX_TOKENS;
const EFFORT = PARSE_EFFORT;

/**
 * The seam tests inject in place of the SDK.
 *
 * Typed as the SDK's own streaming-request shape (not Record<string, unknown>) so the
 * request literal built below is checked at compile time — a renamed or misspelled
 * field (output_config -> output_configs, max_tokens -> maxTokens, a format shape the
 * SDK no longer accepts) now fails `tsc`, rather than compiling clean, passing every
 * test, and 400ing on the first real statement in a Worker.
 *
 * DUPLICATED WITH lib/anthropic/categorize-groups.ts ON PURPOSE — see the fuller
 * note there. Two thin readers of one SDK shape drift into a type error at the call
 * site, never a wrong figure, so the copies stay until a THIRD transport earns a
 * shared module.
 */
export type MessageCreator = (
  params: Anthropic.MessageStreamParams,
) => Promise<unknown>;

export type TransportResult =
  | {
      ok: true;
      text: string;
      usage: { inputTokens: number; outputTokens: number };
    }
  | { ok: false; error: string; admissionOutcome?: AiAdmissionOutcome };

interface SendInput {
  bytes: Uint8Array;
  mime: string;
  apiKey: string;
  /** Server-resolved attribution; never read from a customer body. */
  costContext?: AiCostContext;
  signal?: AbortSignal;
  /** Server-resolved and batch-pinned. Never read a version id from a customer body. */
  promptVersion?: ResolvedPromptVersion;
  document?: RequestDocumentMetadata;
  onRequestPrepared?: (
    snapshot: Awaited<ReturnType<typeof assembleRequest>>["snapshot"],
  ) => Promise<boolean>;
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

function defaultClient(
  apiKey: string,
  context: AiCostContext | undefined,
  stage: AiStage,
  sha256: string | null,
  signal?: AbortSignal,
): MessageCreator {
  return async (params) => {
    if (!context) throw new Error("AI cost attribution unavailable");
    return createTrackedMessage({
      apiKey,
      context,
      stage,
      params,
      parseSha256: sha256,
      maxRetries: 0,
      signal,
    });
  };
}

/** A document type's own instruction and response constraint, paired at one call site. */
interface ParseRequest extends SendInput {
  kind: "bank_parse" | "card_parse" | "cis_parse";
  schema: Record<string, unknown>;
}

/**
 * The shared send owns model pinning, the token ceiling, effort, document encoding,
 * stop-reason handling, truncation and usage. Bank parsing alone disables adaptive
 * thinking to preserve output room for long transaction lists.
 *
 * Every error string is an operator-facing diagnostic and never contains file
 * contents, the encoded payload, or any transcribed figure.
 */
async function sendForParse(input: ParseRequest): Promise<TransportResult> {
  if (!input.promptVersion || input.promptVersion.kind !== input.kind)
    return { ok: false, error: "Pinned AI prompt unavailable" };
  const block = buildStatementBlock(input.bytes, input.mime);
  if (!block.ok) return { ok: false, error: block.error };

  // Bank PDFs can contain hundreds of rows. Keep the approved 64K cap for the
  // transaction JSON rather than letting default adaptive thinking consume it.
  const thinking =
    input.kind === "bank_parse" ? { type: "disabled" as const } : undefined;

  let request: Awaited<ReturnType<typeof assembleRequest>>;
  try {
    request = await assembleRequest({
      kind: input.kind,
      promptVersionId: input.promptVersion.id,
      promptText: input.promptVersion.text,
      documentBlock: block.block,
      document: input.document ?? {
        id: "",
        name: "",
        mime: input.mime,
        sizeBytes: input.bytes.byteLength,
        sha256: "",
      },
      schema: input.schema,
      model: PARSE_MODEL,
      maxTokens: MAX_TOKENS,
      effort: EFFORT,
      ...(thinking ? { thinking: thinking.type } : {}),
    });
    if (
      input.onRequestPrepared &&
      !(await input.onRequestPrepared(request.snapshot))
    )
      return { ok: false, error: "Request snapshot unavailable" };
  } catch {
    return { ok: false, error: "Request snapshot unavailable" };
  }

  const create =
    input.client ??
    defaultClient(
      input.apiKey,
      input.costContext,
      input.kind,
      input.document?.sha256 ?? null,
      input.signal,
    );

  let message: FinalMessage;
  try {
    message = (await create({
      model: PARSE_MODEL,
      max_tokens: MAX_TOKENS,
      ...(thinking ? { thinking } : {}),
      output_config: {
        effort: EFFORT,
        format: {
          type: "json_schema",
          schema: input.schema,
        },
      },
      messages: [
        {
          role: "user",
          content: [
            // Document first, instruction second — the documented ordering.
            ...request.sdkBlocks,
          ],
        },
      ],
      // NO temperature / top_p / top_k. See the file header.
    })) as FinalMessage;
  } catch (error) {
    if (error instanceof AiAdmissionError)
      return {
        ok: false,
        error: "AI processing is temporarily unavailable",
        admissionOutcome: error.outcome,
      };
    // Message only — never spread or serialise the error object. request context
    // (headers, the request body, etc.) can live on other properties of an SDK
    // error, and .message is the one property guaranteed not to carry them.
    const detail = error instanceof Error ? error.message : "unknown error";
    return { ok: false, error: `Parse request failed: ${detail}` };
  }

  // Check stop_reason BEFORE touching content. On a refusal the array is empty or
  // partial, so an unconditional content[0] read throws. Anything other than
  // end_turn is treated as a failure — including reasons this transport never asks
  // for (stop_sequence, tool_use, pause_turn) and model_context_window_exceeded,
  // which would otherwise fall through with partial text and reach the validator
  // as an opaque parse error instead of naming the real cause.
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
        "The response was truncated by the token ceiling (max_tokens): the statement may have more transactions than one request can return.",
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

/**
 * Send one BANK statement for transcription. Returns raw model text — NOT a parsed or
 * reconciled statement. The caller passes the text to parseBankStatementResponse.
 */
export async function sendStatementForParse(
  input: SendInput,
): Promise<TransportResult> {
  return sendForParse({
    ...input,
    kind: "bank_parse",
    schema: BANK_RESPONSE_JSON_SCHEMA,
  });
}

/**
 * Send one CIS payment-and-deduction statement for transcription. Returns raw model text;
 * the caller passes it to parseCisStatementResponse.
 *
 * A separate named door rather than a parameter on the bank one: the bank call site is
 * live, and leaving its signature alone means this refactor cannot change what the
 * working path sends.
 */
export async function sendCisStatementForParse(
  input: SendInput,
): Promise<TransportResult> {
  return sendForParse({
    ...input,
    kind: "cis_parse",
    schema: CIS_RESPONSE_JSON_SCHEMA,
  });
}

/**
 * Send one CREDIT-CARD statement for transcription. Returns raw model text; the caller
 * passes it to parseCardStatementResponse.
 *
 * A third named door, for the same reason the CIS one is separate: the bank call site is
 * live, and a parameter on it could change what the working path sends.
 */
export async function sendCardStatementForParse(
  input: SendInput,
): Promise<TransportResult> {
  return sendForParse({
    ...input,
    kind: "card_parse",
    schema: CARD_RESPONSE_JSON_SCHEMA,
  });
}
