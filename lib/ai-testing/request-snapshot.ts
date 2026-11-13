import type { StatementBlock } from "@/lib/anthropic/document-block";
import { renderGroupsForPrompt } from "@/lib/expense-categorize/protocol";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import type { PromptKind } from "./types";

export interface RequestDocumentMetadata {
  id: string;
  name: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
}

type ParseInput = {
  kind: Exclude<PromptKind, "merchant_category">;
  promptVersionId: string;
  promptText: string;
  documentBlock: StatementBlock;
  document: RequestDocumentMetadata;
  schema: Record<string, unknown>;
  model: string;
  maxTokens: number;
  effort: "high" | "medium" | "low";
  thinking?: "disabled";
};
type CategorizeInput = {
  kind: "merchant_category";
  promptVersionId: string;
  promptText: string;
  groups: readonly MerchantGroup[];
  schema: Record<string, unknown>;
  model: string;
  maxTokens: number;
  effort: "high" | "medium" | "low";
};

export type AssemblyInput = ParseInput | CategorizeInput;

async function sha256(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export const hashRequestValue = sha256;

export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.slice().buffer);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** One assembly drives the SDK and the persisted text-only request preview. */
export async function assembleRequest(input: AssemblyInput) {
  const settings = {
    model: input.model,
    maxTokens: input.maxTokens,
    effort: input.effort,
    ...(input.kind !== "merchant_category" && input.thinking
      ? { thinking: input.thinking }
      : {}),
  };
  const schemaHash = await sha256(input.schema);
  const settingsHash = await sha256(settings);
  if (input.kind === "merchant_category") {
    const dynamicText = renderGroupsForPrompt(input.groups);
    const sdkBlocks = [
      {
        type: "text" as const,
        text: input.promptText,
        cache_control: { type: "ephemeral" as const },
      },
      { type: "text" as const, text: dynamicText },
    ];
    return {
      sdkBlocks,
      schemaHash,
      settingsHash,
      snapshot: {
        kind: input.kind,
        promptVersionId: input.promptVersionId,
        settings,
        schemaHash,
        settingsHash,
        schema: input.schema,
        blocks: [
          {
            type: "text" as const,
            text: sdkBlocks[0].text,
            cacheControl: "ephemeral" as const,
          },
          { type: "text" as const, text: sdkBlocks[1].text },
        ],
      },
    };
  }
  const sdkBlocks = [
    input.documentBlock,
    { type: "text" as const, text: input.promptText },
  ];
  return {
    sdkBlocks,
    schemaHash,
    settingsHash,
    snapshot: {
      kind: input.kind,
      promptVersionId: input.promptVersionId,
      settings,
      schemaHash,
      settingsHash,
      schema: input.schema,
      blocks: [
        { type: input.documentBlock.type, document: input.document },
        { type: "text" as const, text: input.promptText },
      ],
    },
  };
}

export type RequestSnapshot = Awaited<
  ReturnType<typeof assembleRequest>
>["snapshot"];
