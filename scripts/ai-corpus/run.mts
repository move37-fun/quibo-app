import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { TaxRegion } from "../../config/tax-rates.js";
import { compareCorpusActual } from "../../lib/ai-corpus/compare.js";
import {
  answersForDecisions,
  type CorpusDecision,
  type CorpusRunEvidence,
  proposalRowsFromRunEvidence,
  proposalsFromRunEvidence,
  runCustomerAssertions,
  runReplacementSequence,
} from "../../lib/ai-corpus/customer-flow.js";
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
import type { Disposition } from "../../lib/dispositions/store.js";
import { normalizeNarrative } from "../../lib/expense-categorize/merchant.js";
import type { Answer } from "../../lib/live-questions/types.js";
import { CorpusApiClient } from "./api-client.mjs";
import { writeAtomic, writeCorpusArtifacts } from "./report.mjs";

interface CorpusRunnerApi {
  createCase(name: string, taxYear: string): Promise<{ id: string }>;
  upload(
    caseId: string,
    files: { file: File; documentType: "bank" | "credit_card" | "cis" }[],
  ): Promise<{
    batches: {
      batchId: string;
      documentIds: string[];
      documents: { id: string; sha256: string }[];
    }[];
  }>;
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
interface ReplacementProgress {
  caseId?: string;
  documentIds?: string[];
  linked?: boolean[];
  runIds?: string[];
}
interface ScenarioProgress {
  singles: Record<string, CaseProgress>;
  grouped?: { caseId?: string; documentIds?: string[]; linked?: boolean };
  replacement?: ReplacementProgress;
  runId?: string;
  lastStep?: unknown;
  modelCalls: number;
  result?: CorpusResult;
  reportSaved?: boolean;
}

async function runReplacement(
  scenario: CorpusScenario,
  options: RunCorpusOptions,
  journal: Journal,
  save: () => Promise<void>,
  activeKeys: ReadonlySet<string>,
): Promise<{
  result: CorpusResult;
  modelResponses: { stage: string; rawResponse: string }[];
}> {
  const documents = scenario.inputs.filter(
    (input) => input.documentType === "bank" && input.path.endsWith(".pdf"),
  );
  if (documents.length !== 2)
    return {
      result: blocked(scenario, { error: "replacement_needs_two_bank_pdfs" }),
      modelResponses: [],
    };
  const key = scenarioJournalKey(scenario, documents);
  const progress = journal.scenarios[key] ?? { singles: {}, modelCalls: 0 };
  journal.scenarios[key] = progress;
  const state: ReplacementProgress = progress.replacement ?? {
    linked: [],
    runIds: [],
  };
  progress.replacement = state;
  if (progress.result) {
    const previous = state.runIds?.[0]
      ? ((await options.api.results(state.runIds[0])) as RunResponse)
      : null;
    const corrected = state.runIds?.[1]
      ? ((await options.api.results(state.runIds[1])) as RunResponse)
      : null;
    return {
      result: progress.result,
      modelResponses: [
        ...(previous?.modelResponses ?? []),
        ...(corrected?.modelResponses ?? []),
      ],
    };
  }
  const spent = () =>
    [...activeKeys].reduce(
      (sum, key) => sum + (journal.scenarios[key]?.modelCalls ?? 0),
      0,
    );
  if (!state.caseId && spent() >= options.maxModelCalls)
    return {
      result: blocked(scenario, { error: "model_budget_exhausted" }),
      modelResponses: [],
    };
  if (!state.caseId) {
    state.caseId = (
      await options.api.createCase(
        `Corpus ${scenario.id} replacement`.slice(0, 80),
        scenario.taxYear,
      )
    ).id;
    await save();
  }
  const responses: RunResponse[] = [];
  for (let index = 0; index < 2; index++) {
    if (!state.runIds?.[index] && spent() >= options.maxModelCalls)
      return {
        result: blocked(
          scenario,
          { error: "model_budget_exhausted", completedStage: index },
          [state.caseId],
          state.runIds ?? [],
        ),
        modelResponses: responses.flatMap(
          (response) => response.modelResponses ?? [],
        ),
      };
    state.documentIds ??= [];
    state.runIds ??= [];
    state.linked ??= [];
    if (!state.documentIds[index]) {
      const receipt = await options.api.upload(state.caseId, [
        await asFile(options.root, documents[index]),
      ]);
      state.documentIds[index] = uploadedIds(
        [documents[index]],
        receipt.batches,
      )[0];
      await save();
    }
    if (!state.linked[index]) {
      await options.api.link({
        scenarioId: scenario.id,
        fixtureVersion: scenario.version,
        documentSha256: documents[index].sha256,
        role: "single",
        caseId: state.caseId,
        documentId: state.documentIds[index],
      });
      state.linked[index] = true;
      await save();
    }
    if (!state.runIds[index]) {
      state.runIds[index] = (
        await options.api.start(state.caseId, [state.documentIds[index]])
      ).id;
      await save();
    }
    let raw = (await options.api.results(state.runIds[index])) as RunResponse;
    for (
      let step = 0;
      !["completed", "failed", "cancelled"].includes(raw.run.status);
      step++
    ) {
      if (step > 200 || spent() >= options.maxModelCalls)
        return {
          result: blocked(
            scenario,
            { error: "model_budget_exhausted", completedStage: index },
            [state.caseId],
            state.runIds,
          ),
          modelResponses: responses.flatMap(
            (response) => response.modelResponses ?? [],
          ),
        };
      await options.api.advance(state.runIds[index]);
      raw = (await options.api.results(state.runIds[index])) as RunResponse;
      progress.modelCalls =
        responses.reduce(
          (sum, response) => sum + response.run.requestSnapshots.length,
          0,
        ) + raw.run.requestSnapshots.length;
      await save();
    }
    responses.push(raw);
    progress.modelCalls = responses.reduce(
      (sum, response) => sum + response.run.requestSnapshots.length,
      0,
    );
    await save();
    if (raw.run.status !== "completed")
      return {
        result: blocked(
          scenario,
          { error: "replacement_run_failed", stage: index },
          [state.caseId],
          state.runIds,
        ),
        modelResponses: responses.flatMap(
          (response) => response.modelResponses ?? [],
        ),
      };
  }
  const [original, corrected] = responses;
  const previous = proposalsFromRunEvidence(
    original as unknown as CorpusRunEvidence,
  );
  const replacement = proposalsFromRunEvidence(
    corrected as unknown as CorpusRunEvidence,
  );
  if (
    previous.missingMerchantKeys.length ||
    replacement.missingMerchantKeys.length
  )
    return {
      result: blocked(
        scenario,
        {
          error: "replacement_proposal_missing",
          previous: previous.missingMerchantKeys,
          replacement: replacement.missingMerchantKeys,
        },
        [state.caseId],
        state.runIds,
      ),
      modelResponses: responses.flatMap(
        (response) => response.modelResponses ?? [],
      ),
    };
  const answerInput = scenario.inputs.find((input) =>
    input.path.endsWith("prior-answers.json"),
  );
  if (!answerInput) throw new Error("Replacement answer fixture is missing");
  const answerBytes = await readFile(join(options.root, answerInput.path));
  if (
    createHash("sha256").update(answerBytes).digest("hex") !==
    answerInput.sha256
  )
    throw new Error("Replacement answer fixture changed");
  const prior = JSON.parse(answerBytes.toString("utf8")) as {
    merchantKey?: string;
  };
  if (!prior.merchantKey)
    throw new Error("Replacement prior merchant is missing");
  const priorAnswers: Answer[] = [
    {
      questionId: `confirm_batch:${normalizeNarrative(prior.merchantKey)}`,
      kind: "confirm_batch",
      accepted: true,
      category: null,
    },
  ];
  const previousRows = [
    ...new Set(
      original.files.map(
        (file) =>
          (file as unknown as { document: { batchId: string } }).document
            .batchId,
      ),
    ),
  ].flatMap((batchId) =>
    proposalRowsFromRunEvidence(
      original as unknown as CorpusRunEvidence,
      batchId,
    ),
  );
  const evaluated = runReplacementSequence({
    scenario,
    previousGroups: previous.groups,
    replacementGroups: replacement.groups,
    previousRows,
    priorAnswers,
    sourceActual: projectRunResults(
      corrected as Parameters<typeof projectRunResults>[0],
    ),
  });
  evaluated.caseIds = [state.caseId];
  evaluated.runIds = state.runIds ?? [];
  evaluated.modelCalls = progress.modelCalls;
  return {
    result: evaluated,
    modelResponses: responses.flatMap(
      (response) => response.modelResponses ?? [],
    ),
  };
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

/** An oracle or customer-answer edit must invalidate a completed run as surely as a PDF edit. */
function scenarioJournalKey(
  scenario: CorpusScenario,
  documents: CorpusInput[],
): string {
  return hash([
    scenario.id,
    scenario.version,
    documents.map((input) => input.sha256),
    scenario.assertions,
    scenario.answers,
    scenario.knownDefect,
  ]);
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
  batches: { documents: { id: string; sha256: string }[] }[],
): string[] {
  const byHash = new Map<string, string>();
  for (const batch of batches)
    for (const document of batch.documents) {
      if (
        !/^[0-9a-f]{64}$/.test(document.sha256) ||
        !document.id ||
        byHash.has(document.sha256)
      )
        throw new Error("Corpus upload returned an invalid document receipt");
      byHash.set(document.sha256, document.id);
    }
  const ids = inputs.map((input) => byHash.get(input.sha256));
  if (
    ids.some((id) => !id) ||
    byHash.size !== new Set(inputs.map((input) => input.sha256)).size
  )
    throw new Error("Corpus upload did not return every distinct document");
  return [...new Set(ids as string[])];
}

async function runLive(
  scenario: CorpusScenario,
  options: RunCorpusOptions,
  journal: Journal,
  save: () => Promise<void>,
  activeKeys: ReadonlySet<string>,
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
  const key = scenarioJournalKey(scenario, documents);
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
    [...activeKeys].reduce(
      (sum, key) => sum + (journal.scenarios[key]?.modelCalls ?? 0),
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
  let actual: Record<string, unknown> = projectRunResults(
    raw as Parameters<typeof projectRunResults>[0],
  );
  let comparison = compareCorpusActual(scenario, actual);
  if (scenario.answers !== undefined) {
    const script = scenario.answers as {
      answers?: unknown;
      decisions?: unknown;
      region?: unknown;
      dispositions?: unknown;
    };
    if (
      !script ||
      !Array.isArray(script.answers) ||
      script.answers.some(
        (answer) =>
          !answer ||
          typeof answer.questionId !== "string" ||
          typeof answer.kind !== "string",
      )
    )
      throw new Error(`Invalid scripted answers: ${scenario.id}`);
    if (
      script.dispositions !== undefined &&
      (!Array.isArray(script.dispositions) ||
        script.dispositions.some(
          (item) =>
            !item ||
            typeof item.lineKey !== "string" ||
            typeof item.merchantKey !== "string",
        ))
    )
      throw new Error(`Invalid scripted payment decisions: ${scenario.id}`);
    if (
      script.decisions !== undefined &&
      (!Array.isArray(script.decisions) ||
        script.decisions.some(
          (item) =>
            !item ||
            typeof item.merchantKey !== "string" ||
            (typeof item.category !== "string" && item.category !== null),
        ))
    )
      throw new Error(`Invalid scripted merchant decisions: ${scenario.id}`);
    const region =
      script.region === "rest_of_uk" || script.region === "scotland"
        ? (script.region as TaxRegion)
        : "rest_of_uk";
    try {
      const rebuilt = proposalsFromRunEvidence(
        raw as unknown as CorpusRunEvidence,
      );
      if (rebuilt.missingMerchantKeys.length)
        throw new Error(
          `Missing proposals: ${rebuilt.missingMerchantKeys.join(", ")}`,
        );
      const customer = runCustomerAssertions({
        scenario,
        proposals: rebuilt.proposals,
        answers: [
          ...(script.answers as Answer[]),
          ...answersForDecisions(
            rebuilt.proposals,
            (script.decisions ?? []) as CorpusDecision[],
          ),
        ],
        taxYear: scenario.taxYear,
        region,
        dispositions: new Map(
          ((script.dispositions ?? []) as Disposition[]).map((item) => [
            item.lineKey,
            item,
          ]),
        ),
        sourceActual: actual,
      });
      actual = customer.actual as Record<string, unknown>;
      comparison = { status: customer.status, diffs: customer.diffs };
    } catch (error) {
      actual = {
        ...actual,
        customer: {
          error: error instanceof Error ? error.message : "unavailable",
        },
      };
      comparison = compareCorpusActual(scenario, actual);
      if (!comparison.diffs.length)
        comparison = {
          status: "failed",
          diffs: [
            {
              path: "/customer/error",
              expected: null,
              actual: (actual.customer as { error: string }).error,
              kind: "extra",
            },
          ],
        };
    }
  }
  const diffs = [...comparison.diffs];
  for (const [index, file] of raw.files.entries()) {
    if (file.outcome !== "failed") continue;
    const codeAssertion = scenario.assertions.some(
      (assertion) =>
        assertion.path === `/documents/${index}/code` &&
        ((assertion.operator === "eq" && assertion.expected === file.code) ||
          (assertion.operator === "one_of" &&
            (assertion.expected as unknown[]).includes(file.code))),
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
      ...(progress.grouped?.caseId ? [progress.grouped.caseId] : []),
      ...Object.values(progress.singles).map(
        (single) => single.caseId as string,
      ),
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
  const activeKeys = new Set(
    selected.map((scenario) =>
      scenarioJournalKey(
        scenario,
        scenario.inputs.filter(
          (input) =>
            input.documentType &&
            input.path.toLowerCase().endsWith(".pdf") &&
            (scenario.executor !== "replacement" ||
              input.documentType === "bank"),
        ),
      ),
    ),
  );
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
      evaluated = await runLive(scenario, options, journal, save, activeKeys);
    else if (scenario.executor === "replacement")
      evaluated = await runReplacement(
        scenario,
        options,
        journal,
        save,
        activeKeys,
      );
    else
      evaluated = {
        result: blocked(scenario, { error: "unsupported_executor" }),
        modelResponses: [],
      };
    const paths = await writeCorpusArtifacts(
      options.artifactDir,
      evaluated.result,
      evaluated.modelResponses,
    );
    evaluated.result.artifacts = paths;
    if (
      (scenario.executor === "live" || scenario.executor === "replacement") &&
      scenario.runModel !== false &&
      evaluated.result.runIds.length &&
      evaluated.result.status !== "blocked"
    ) {
      const documents = scenario.inputs.filter(
        (input) =>
          input.documentType && input.path.toLowerCase().endsWith(".pdf"),
      );
      const key = scenarioJournalKey(scenario, documents);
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
