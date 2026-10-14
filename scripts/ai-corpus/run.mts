import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareCorpusActual } from "../../lib/ai-corpus/compare.js";
import { listCorpusScenarios } from "../../lib/ai-corpus/load.js";
import {
  createLocalAdapters,
  runLocalScenario,
} from "../../lib/ai-corpus/local-executors.js";
import { projectRunResults } from "../../lib/ai-corpus/project.js";
import type {
  CorpusInput,
  CorpusResult,
  CorpusScenario,
} from "../../lib/ai-corpus/types.js";
import { CorpusApiClient } from "./api-client.mjs";
import { writeAtomic, writeCorpusArtifacts } from "./report.mjs";

interface CorpusRunnerApi {
  createCase(name: string, taxYear: string): Promise<{ id: string }>;
  upload(
    caseId: string,
    files: { file: File; documentType: "bank" | "credit_card" | "cis" }[],
  ): Promise<{ batches: { batchId: string; documentIds: string[] }[] }>;
  link(link: {
    scenarioId: string;
    fixtureVersion: string;
    documentSha256: string;
    role: "single" | "grouped";
    caseId: string;
    documentId?: string | null;
  }): Promise<unknown>;
  start(caseId: string, documentIds: string[]): Promise<{ id: string }>;
  advance(runId: string): Promise<{ status: string; step: unknown }>;
  results(runId: string): Promise<unknown>;
  saveReport(report: CorpusResult, fixtureVersion: string): Promise<unknown>;
}

interface RunResponse {
  run: { status: string; requestSnapshots: unknown[]; stepResults: unknown[] };
  files: { outcome: string; code: string | null }[];
  modelResponses?: { stage: string; rawResponse: string }[];
  [key: string]: unknown;
}

interface CaseProgress {
  caseId?: string;
  documentId?: string;
  linked?: boolean;
}
interface ScenarioProgress {
  singles: Record<string, CaseProgress>;
  grouped?: { caseId?: string; documentIds?: string[]; linked?: boolean };
  runId?: string;
  lastStep?: unknown;
  modelCalls: number;
  result?: CorpusResult;
  reportSaved?: boolean;
}
interface Journal {
  version: 1;
  scenarios: Record<string, ScenarioProgress>;
}

export interface RunCorpusOptions {
  ids?: string[];
  all?: boolean;
  maxModelCalls: number;
  resumePath: string;
  artifactDir: string;
  api: CorpusRunnerApi;
  root: string;
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function loadJournal(path: string): Promise<Journal> {
  try {
    const value = JSON.parse(await readFile(path, "utf8")) as Journal;
    if (
      value.version !== 1 ||
      !value.scenarios ||
      typeof value.scenarios !== "object"
    )
      throw new Error("Invalid corpus resume journal");
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { version: 1, scenarios: {} };
    throw error;
  }
}

function sourceHashes(scenario: CorpusScenario): Record<string, string> {
  return Object.fromEntries(
    scenario.inputs.map((input) => [input.path, input.sha256]),
  );
}

function blocked(
  scenario: CorpusScenario,
  actual: unknown,
  caseIds: string[] = [],
  runIds: string[] = [],
): CorpusResult {
  return {
    scenarioId: scenario.id,
    status: "blocked",
    executor: scenario.executor,
    caseIds,
    runIds,
    actual,
    diffs: compareCorpusActual(scenario, actual).diffs,
    sourceHashes: sourceHashes(scenario),
    modelCalls: 0,
    artifacts: [],
  };
}

async function asFile(
  root: string,
  input: CorpusInput,
): Promise<{ file: File; documentType: "bank" | "credit_card" | "cis" }> {
  if (!input.documentType)
    throw new Error(`Missing document type: ${input.path}`);
  const bytes = await readFile(join(root, input.path));
  const actualHash = createHash("sha256").update(bytes).digest("hex");
  if (actualHash !== input.sha256)
    throw new Error(`Fixture changed: ${input.path}`);
  return {
    file: new File([bytes], basename(input.path), { type: "application/pdf" }),
    documentType: input.documentType,
  };
}

function uploadedIds(
  inputs: CorpusInput[],
  batches: { documentIds: string[] }[],
): string[] {
  if (batches.length === 1 && batches[0]?.documentIds.length === inputs.length)
    return batches[0].documentIds;
  const regular = inputs.filter((input) => input.documentType !== "cis");
  const cis = inputs.filter((input) => input.documentType === "cis");
  if (batches.length !== Number(regular.length > 0) + Number(cis.length > 0))
    throw new Error("Corpus upload did not return the expected batches");
  const regularIds = regular.length ? (batches[0]?.documentIds ?? []) : [];
  const cisIds = cis.length
    ? (batches[batches.length - 1]?.documentIds ?? [])
    : [];
  if (regularIds.length !== regular.length || cisIds.length !== cis.length)
    throw new Error("Corpus upload did not return every document");
  let regularIndex = 0;
  let cisIndex = 0;
  return inputs.map((input) =>
    input.documentType === "cis"
      ? cisIds[cisIndex++]
      : regularIds[regularIndex++],
  );
}

async function runLive(
  scenario: CorpusScenario,
  options: RunCorpusOptions,
  journal: Journal,
  save: () => Promise<void>,
): Promise<{
  result: CorpusResult;
  modelResponses: { stage: string; rawResponse: string }[];
}> {
  const documents = scenario.inputs.filter(
    (input) => input.documentType && input.path.toLowerCase().endsWith(".pdf"),
  );
  if (!documents.length)
    return {
      result: blocked(scenario, { error: "no_pdf_input" }),
      modelResponses: [],
    };
  const key = hash([
    scenario.id,
    scenario.version,
    documents.map((input) => input.sha256),
  ]);
  const progress = journal.scenarios[key] ?? { singles: {}, modelCalls: 0 };
  journal.scenarios[key] = progress;
  if (progress.result) {
    const raw = progress.runId
      ? ((await options.api.results(progress.runId)) as RunResponse)
      : null;
    return {
      result: progress.result,
      modelResponses: raw?.modelResponses ?? [],
    };
  }
  const spent = () =>
    Object.values(journal.scenarios).reduce(
      (sum, item) => sum + item.modelCalls,
      0,
    );
  if (!progress.runId && spent() >= options.maxModelCalls)
    return {
      result: blocked(scenario, {
        error: "model_budget_exhausted",
        modelCalls: 0,
      }),
      modelResponses: [],
    };

  for (const input of documents) {
    const single = progress.singles[input.path] ?? {};
    progress.singles[input.path] = single;
    if (!single.caseId) {
      single.caseId = (
        await options.api.createCase(
          `Corpus ${scenario.id} ${basename(input.path)}`.slice(0, 80),
          scenario.taxYear,
        )
      ).id;
      await save();
    }
    if (!single.documentId) {
      const uploaded = await options.api.upload(single.caseId, [
        await asFile(options.root, input),
      ]);
      single.documentId = uploadedIds([input], uploaded.batches)[0];
      await save();
    }
    if (!single.linked) {
      await options.api.link({
        scenarioId: scenario.id,
        fixtureVersion: scenario.version,
        documentSha256: input.sha256,
        role: "single",
        caseId: single.caseId,
        documentId: single.documentId,
      });
      single.linked = true;
      await save();
    }
  }

  let caseId: string;
  let documentIds: string[];
  if (documents.length > 1) {
    const grouped = progress.grouped ?? {};
    progress.grouped = grouped;
    if (!grouped.caseId) {
      grouped.caseId = (
        await options.api.createCase(
          `Corpus ${scenario.id} interaction`.slice(0, 80),
          scenario.taxYear,
        )
      ).id;
      await save();
    }
    if (!grouped.documentIds) {
      const files = await Promise.all(
        documents.map((input) => asFile(options.root, input)),
      );
      const uploaded = await options.api.upload(grouped.caseId, files);
      grouped.documentIds = uploadedIds(documents, uploaded.batches);
      await save();
    }
    if (!grouped.linked) {
      await options.api.link({
        scenarioId: scenario.id,
        fixtureVersion: scenario.version,
        documentSha256: hash(documents.map((input) => input.sha256)),
        role: "grouped",
        caseId: grouped.caseId,
      });
      grouped.linked = true;
      await save();
    }
    caseId = grouped.caseId;
    documentIds = grouped.documentIds;
  } else {
    caseId = progress.singles[documents[0].path].caseId as string;
    documentIds = [progress.singles[documents[0].path].documentId as string];
  }

  if (!progress.runId) {
    progress.runId = (await options.api.start(caseId, documentIds)).id;
    await save();
  }
  let raw = (await options.api.results(progress.runId)) as RunResponse;
  progress.modelCalls = Math.max(
    progress.modelCalls,
    raw.run.requestSnapshots.length,
  );
  await save();
  for (
    let step = 0;
    !["completed", "failed", "cancelled"].includes(raw.run.status);
    step++
  ) {
    if (step > 200 || spent() >= options.maxModelCalls)
      return {
        result: blocked(
          scenario,
          { error: "model_budget_exhausted", runStatus: raw.run.status },
          Object.values(progress.singles).map(
            (single) => single.caseId as string,
          ),
          [progress.runId],
        ),
        modelResponses: [],
      };
    const advanced = await options.api.advance(progress.runId);
    progress.lastStep = advanced.step;
    await save();
    raw = (await options.api.results(progress.runId)) as RunResponse;
    progress.modelCalls = Math.max(
      progress.modelCalls,
      raw.run.requestSnapshots.length,
    );
    await save();
  }
  const actual = projectRunResults(
    raw as Parameters<typeof projectRunResults>[0],
  );
  const comparison = compareCorpusActual(scenario, actual);
  const diffs = [...comparison.diffs];
  for (const [index, file] of raw.files.entries()) {
    if (file.outcome !== "failed") continue;
    const codeAssertion = scenario.assertions.some(
      (assertion) =>
        assertion.path === `/documents/${index}/code` &&
        assertion.operator === "eq" &&
        assertion.expected === file.code,
    );
    const outcomeAssertion = scenario.assertions.some(
      (assertion) =>
        assertion.path === `/documents/${index}/outcome` &&
        assertion.operator === "eq" &&
        assertion.expected === "failed",
    );
    if (!codeAssertion && !outcomeAssertion)
      diffs.push({
        path: `/documents/${index}/outcome`,
        expected: "reconciled",
        actual: "failed",
        kind: "changed",
        sourcePath: documents[index]?.path,
      });
  }
  const result: CorpusResult = {
    scenarioId: scenario.id,
    status: diffs.length ? "failed" : comparison.status,
    executor: scenario.executor,
    caseIds: [
      ...Object.values(progress.singles).map(
        (single) => single.caseId as string,
      ),
      ...(progress.grouped?.caseId ? [progress.grouped.caseId] : []),
    ],
    runIds: [progress.runId],
    actual,
    diffs,
    sourceHashes: sourceHashes(scenario),
    modelCalls: progress.modelCalls,
    artifacts: [],
  };
  return { result, modelResponses: raw.modelResponses ?? [] };
}

export async function runCorpus(
  options: RunCorpusOptions,
): Promise<CorpusResult[]> {
  if (!Number.isSafeInteger(options.maxModelCalls) || options.maxModelCalls < 0)
    throw new Error("An explicit non-negative model-call budget is required");
  const scenarios = listCorpusScenarios(options.root);
  const selected = options.all
    ? scenarios
    : scenarios.filter((scenario) => options.ids?.includes(scenario.id));
  if (
    !selected.length ||
    (!options.all && selected.length !== new Set(options.ids).size)
  )
    throw new Error("Unknown or missing corpus scenario selection");
  const journal = await loadJournal(options.resumePath);
  const save = () =>
    writeAtomic(options.resumePath, `${JSON.stringify(journal, null, 2)}\n`);
  const results: CorpusResult[] = [];
  for (const scenario of selected) {
    let evaluated: {
      result: CorpusResult;
      modelResponses: { stage: string; rawResponse: string }[];
    };
    if (
      ["upload_rejection", "mock_transport", "legacy_image"].includes(
        scenario.executor,
      ) ||
      scenario.runModel === false
    )
      evaluated = {
        result: await runLocalScenario(
          scenario,
          createLocalAdapters(options.root),
        ),
        modelResponses: [],
      };
    else if (scenario.executor === "live")
      evaluated = await runLive(scenario, options, journal, save);
    else
      evaluated = {
        result: blocked(scenario, { error: "replacement_executor_pending" }),
        modelResponses: [],
      };
    const paths = await writeCorpusArtifacts(
      options.artifactDir,
      evaluated.result,
      evaluated.modelResponses,
    );
    evaluated.result.artifacts = paths;
    if (
      scenario.executor === "live" &&
      scenario.runModel !== false &&
      evaluated.result.runIds.length
    ) {
      const documents = scenario.inputs.filter(
        (input) =>
          input.documentType && input.path.toLowerCase().endsWith(".pdf"),
      );
      const key = hash([
        scenario.id,
        scenario.version,
        documents.map((input) => input.sha256),
      ]);
      const progress = journal.scenarios[key];
      if (progress) {
        progress.result = evaluated.result;
        await save();
        if (!progress.reportSaved) {
          await options.api.saveReport(evaluated.result, scenario.version);
          progress.reportSaved = true;
          await save();
        }
      }
    }
    results.push(evaluated.result);
  }
  return results;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  const args = process.argv.slice(2);
  const ids = args
    .flatMap((item, index) => (item === "--id" ? [args[index + 1]] : []))
    .filter((id): id is string => !!id);
  const all = args.includes("--all");
  const budgetIndex = args.indexOf("--max-model-calls");
  const maxModelCalls =
    budgetIndex >= 0 ? Number(args[budgetIndex + 1]) : Number.NaN;
  const target = process.env.AI_CORPUS_TARGET === "local" ? "local" : "staging";
  const api = new CorpusApiClient({
    baseUrl: process.env.AI_CORPUS_URL ?? "",
    target,
    token: process.env.AI_CORPUS_RUN_TOKEN ?? "",
  });
  const results = await runCorpus({
    ids,
    all,
    maxModelCalls,
    api,
    root: resolve("test/fixtures/ai-intake-corpus"),
    resumePath: resolve(".superpowers/ai-corpus/journal.json"),
    artifactDir: resolve(".superpowers/ai-corpus/reports"),
  });
  for (const result of results)
    process.stdout.write(
      `${result.status}\t${result.scenarioId}\t${result.diffs.length} diffs\n`,
    );
  if (
    results.some((result) =>
      ["failed", "blocked", "unreviewed"].includes(result.status),
    )
  )
    process.exitCode = 1;
}
