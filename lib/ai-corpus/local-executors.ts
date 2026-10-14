import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  type TestUploadFileShape,
  validateTestUploadFiles,
} from "@/lib/ai-testing/upload-validation";
import { buildStatementBlock } from "@/lib/anthropic/document-block";
import { categorizeGroups } from "@/lib/expense-categorize/categorize";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import { compareCorpusActual } from "./compare";
import type { CorpusInput, CorpusResult, CorpusScenario } from "./types";

export interface LocalAdapters {
  readUpload(input: CorpusInput): Promise<TestUploadFileShape>;
  readText(input: CorpusInput): Promise<string>;
  validateUpload(files: readonly TestUploadFileShape[]): string | null;
  parseMockResponse(raw: string): ReturnType<typeof categorizeGroups>;
  acceptsLegacyImage(bytes: Uint8Array, mime: string): boolean;
}

function mimeFor(path: string): string {
  if (/\.jpe?g$/i.test(path)) return "image/jpeg";
  if (/\.docx$/i.test(path))
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  return "application/pdf";
}

export function createLocalAdapters(root: string): LocalAdapters {
  async function inputBytes(input: CorpusInput): Promise<Buffer> {
    try {
      return await readFile(join(root, input.path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const inventory = JSON.parse(
        await readFile(join(root, "00-manifest/hashes.json"), "utf8"),
      ) as {
        files: Record<
          string,
          { generated?: boolean; recipe?: string; sizeBytes: number }
        >;
      };
      const entry = inventory.files[input.path];
      if (!entry?.generated || !entry.recipe) throw error;
      // The local upload boundary reads only length and %PDF-; byte-accurate
      // materialization and SHA validation happen in corpus:validate.
      const recipe = await readFile(join(root, entry.recipe));
      const bytes = Buffer.alloc(entry.sizeBytes);
      recipe.copy(bytes, 0, 0, 5);
      return bytes;
    }
  }
  const merchantGroup: MerchantGroup = {
    merchantKey: "SCREWFIX",
    exampleDescription: "SCREWFIX",
    lines: [
      { date: "2025-04-10", description: "SCREWFIX", moneyOutPence: 100 },
    ],
    totalPence: 100,
  };
  return {
    async readUpload(input) {
      const bytes = await inputBytes(input);
      if (!input.documentType)
        throw new Error(`Missing document type: ${input.path}`);
      return {
        name: basename(input.path),
        type: mimeFor(input.path),
        size: bytes.byteLength,
        bytes,
        documentType: input.documentType,
      };
    },
    async readText(input) {
      return readFile(join(root, input.path), "utf8");
    },
    validateUpload: validateTestUploadFiles,
    parseMockResponse(raw) {
      return categorizeGroups([merchantGroup], raw);
    },
    acceptsLegacyImage(bytes, mime) {
      const block = buildStatementBlock(bytes, mime);
      return block.ok && block.block.type === "image";
    },
  };
}

function sourceHashes(scenario: CorpusScenario): Record<string, string> {
  return Object.fromEntries(
    scenario.inputs.map((input) => [input.path, input.sha256]),
  );
}

export async function runLocalScenario(
  scenario: CorpusScenario,
  adapters: LocalAdapters,
): Promise<CorpusResult> {
  let actual: Record<string, unknown>;
  let blocked = false;
  if (scenario.executor === "upload_rejection" || scenario.runModel === false) {
    const files = await Promise.all(
      scenario.inputs.map((input) => adapters.readUpload(input)),
    );
    const error = adapters.validateUpload(files);
    actual = {
      upload: {
        accepted: error === null,
        documentCount: error === null ? files.length : 0,
        code: error,
      },
      modelCalls: 0,
    };
  } else if (scenario.executor === "mock_transport") {
    const input = scenario.inputs.find((item) =>
      /\.json(?:\.txt)?$/i.test(item.path),
    );
    if (!input) throw new Error(`Missing mock response input: ${scenario.id}`);
    const parsed = adapters.parseMockResponse(await adapters.readText(input));
    actual = {
      transport: { code: parsed.ok ? "accepted" : "invalid_response" },
      proposalCount: parsed.ok ? parsed.value.length : 0,
      modelCalls: 0,
    };
  } else if (scenario.executor === "legacy_image") {
    const input = scenario.inputs.find((item) => /\.jpe?g$/i.test(item.path));
    if (!input) throw new Error(`Missing legacy image input: ${scenario.id}`);
    const file = await adapters.readUpload(input);
    actual = {
      upload: { accepted: adapters.validateUpload([file]) === null },
      legacy: {
        transportAccepted: adapters.acceptsLegacyImage(file.bytes, file.type),
        requiresLiveModel: true,
      },
      modelCalls: 0,
    };
    blocked = true;
  } else {
    throw new Error(`Scenario requires a live executor: ${scenario.id}`);
  }
  const comparison = compareCorpusActual(scenario, actual);
  return {
    scenarioId: scenario.id,
    status: blocked ? "blocked" : comparison.status,
    executor: scenario.executor,
    caseIds: [],
    runIds: [],
    actual,
    diffs: comparison.diffs,
    sourceHashes: sourceHashes(scenario),
    modelCalls: 0,
    artifacts: [],
  };
}
