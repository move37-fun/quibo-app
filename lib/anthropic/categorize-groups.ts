/**
 * The categorise transport — the second place a customer's financial data
 * leaves this system, after lib/anthropic/parse-statement.ts.
 *
 * Deliberately thin, like its sibling: it assembles a request, sends it, and
 * hands the raw text back. Every judgement about whether that text is
 * trustworthy stays in lib/expense-categorize/, which is pure and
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

import type Anthropic from "@anthropic-ai/sdk";
import type { AiCostContext, AiStage } from "@/lib/ai-costs/types";
import type { ResolvedPromptVersion } from "@/lib/ai-testing/prompts";
import { assembleRequest } from "@/lib/ai-testing/request-snapshot";
import { createTrackedMessage } from "@/lib/anthropic/tracked-message";
import { CATEGORIZE_RESPONSE_SCHEMA } from "@/lib/expense-categorize/protocol";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import {
  AiAdmissionError,
  type AiAdmissionOutcome,
} from "@/lib/pipeline/ai-transmission-guard";

/** Pinned model, matching PARSE_MODEL — Opus-tier is what a ZDR org requires. */
export const CATEGORIZE_MODEL = "claude-opus-5" as const;

/**
 * Output ceiling. Far smaller than the parse transport's 64000: the response is
 * one short object per merchant, not a transcription of every transaction. Still
 * generous, because thinking is on by default on Opus 5 and max_tokens caps
 * thinking PLUS response text together.
 */
export const CATEGORIZE_MAX_TOKENS = 16000;

/**
 * Effort. `medium` rather than parse's `high`, and the reasoning differs:
 * parse has a hard automated oracle (the reconciliation gate) so its level was
 * swept empirically. This step has NO such oracle — a wrong category is caught
 * by the customer, not by arithmetic — so the level is set by the difficulty of
 * the question, which is narrow ("what does this merchant sell"). Record a
 * corpus if you change it.
 */
export const CATEGORIZE_EFFORT = "medium" as const;
const MAX_TOKENS = CATEGORIZE_MAX_TOKENS;
const EFFORT = CATEGORIZE_EFFORT;

/** The seam tests inject in place of the SDK. Typed as the SDK's own shape so a
 * misspelled field fails `tsc` rather than 400ing on the first real batch.
 *
 * DUPLICATED WITH lib/anthropic/parse-statement.ts ON PURPOSE — `MessageCreator`
 * and `FinalMessage` below are byte-for-byte the same there. Both are thin readers
 * of one SDK shape, so a drift between them surfaces as a type error at the call
 * site rather than as a wrong figure, and the indirection of a shared
 * lib/anthropic/message.ts costs more than the two copies do. Extract if a THIRD
 * transport ever lands; two is not enough to earn it. (Recorded here so this is
 * read as a decision, not an oversight — #251 deliberately added no third
 * transport, so the trigger has not fired.) */
export type MessageCreator = (
  params: Anthropic.MessageStreamParams,
) => Promise<unknown>;

export type CategorizeTransportResult =
  | {
      ok: true;
      text: string;
      usage: { inputTokens: number; outputTokens: number };
    }
  | { ok: false; error: string; admissionOutcome?: AiAdmissionOutcome };

interface SendInput {
  groups: readonly MerchantGroup[];
  apiKey: string;
  /** Server-resolved attribution; never read from a customer body. */
  costContext?: AiCostContext;
  promptVersion?: ResolvedPromptVersion;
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
): MessageCreator {
  return async (params) => {
    if (!context) throw new Error("AI cost attribution unavailable");
    return createTrackedMessage({ apiKey, context, stage, params });
  };
}

/**
 * Send one batch of merchant groups for classification. Returns raw model text —
 * NOT validated proposals. The caller passes the text to `categorizeGroups`.
 *
 * Every error string is an operator-facing diagnostic and never contains a
 * merchant narrative or an amount.
 */
export async function sendGroupsForCategorize(
  input: SendInput,
): Promise<CategorizeTransportResult> {
  if (!input.promptVersion || input.promptVersion.kind !== "merchant_category")
    return { ok: false, error: "Pinned AI prompt unavailable" };
  let request: Awaited<ReturnType<typeof assembleRequest>>;
  try {
    request = await assembleRequest({
      kind: "merchant_category",
      promptVersionId: input.promptVersion.id,
      promptText: input.promptVersion.text,
      groups: input.groups,
      schema: CATEGORIZE_RESPONSE_SCHEMA,
      model: CATEGORIZE_MODEL,
      maxTokens: MAX_TOKENS,
      effort: EFFORT,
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
    defaultClient(input.apiKey, input.costContext, "merchant_category");

  let message: FinalMessage;
  try {
    message = (await create({
      model: CATEGORIZE_MODEL,
      max_tokens: MAX_TOKENS,
      output_config: {
        effort: EFFORT,
        format: {
          type: "json_schema",
          schema: CATEGORIZE_RESPONSE_SCHEMA,
        },
      },
      messages: [
        {
          role: "user",
          content: request.sdkBlocks,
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
        "The response was truncated by the token ceiling (max_tokens): the batch may have more merchants than one request can answer.",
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
