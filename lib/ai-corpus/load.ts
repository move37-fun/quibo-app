import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { isAiTestTaxYear } from "@/lib/ai-testing/tax-year";
import type {
  CorpusAssertion,
  CorpusExecutor,
  CorpusInput,
  CorpusScenario,
} from "./types";

interface Manifest {
  corpus_version: string;
  tax_year: string;
  scenarios: {
    id: string;
    path: string;
    result_type: string;
    tax_year?: string;
  }[];
}

interface ExpectedFile {
  scenario_id: string;
  input_files: string[];
}

interface AssertionFile {
  executor: CorpusExecutor;
  runModel?: boolean;
  documentTypes?: Record<string, CorpusInput["documentType"]>;
  assertions: CorpusAssertion[];
  answers?: unknown;
  knownDefect?: boolean;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function within(root: string, relative: string): string {
  const path = resolve(root, relative);
  if (!path.startsWith(`${resolve(root)}${sep}`))
    throw new Error(`Input escapes corpus root: ${relative}`);
  return path;
}

function manifestFor(root: string): Manifest {
  const manifest = readJson<Manifest>(
    within(root, "00-manifest/scenarios.json"),
  );
  const seen = new Set<string>();
  for (const scenario of manifest.scenarios) {
    if (seen.has(scenario.id))
      throw new Error(`Duplicate scenario ID: ${scenario.id}`);
    seen.add(scenario.id);
  }
  return manifest;
}

const EXECUTORS = new Set<CorpusExecutor>([
  "live",
  "upload_rejection",
  "mock_transport",
  "legacy_image",
  "replacement",
]);
const OPERATORS = new Set<CorpusAssertion["operator"]>([
  "eq",
  "one_of",
  "contains",
  "absent",
]);

export function loadCorpusScenario(root: string, id: string): CorpusScenario {
  const manifest = manifestFor(root);
  const descriptor = manifest.scenarios.find((scenario) => scenario.id === id);
  if (!descriptor) throw new Error(`Unknown scenario: ${id}`);
  if (descriptor.path !== descriptor.id)
    throw new Error(`Scenario path differs from ID: ${id}`);
  const taxYear = descriptor.tax_year ?? manifest.tax_year;
  if (!isAiTestTaxYear(taxYear))
    throw new Error(`Unsupported tax year: ${taxYear}`);
  const expected = readJson<ExpectedFile>(within(root, `${id}/expected.json`));
  const oracle = readJson<AssertionFile>(within(root, `${id}/assertions.json`));
  const inventory = readJson<{
    files: Record<string, { sha256: string }>;
  }>(within(root, "00-manifest/hashes.json"));
  if (expected.scenario_id !== id)
    throw new Error(`Expected ID mismatch: ${id}`);
  if (!EXECUTORS.has(oracle.executor))
    throw new Error(`Unknown executor: ${id}`);
  if (!Array.isArray(oracle.assertions) || oracle.assertions.length === 0)
    throw new Error(`No executable assertions: ${id}`);
  for (const assertion of oracle.assertions) {
    if (!OPERATORS.has(assertion.operator))
      throw new Error(`Unknown assertion operator: ${assertion.operator}`);
    if (!/^\/(?:[^~]|~[01])*$/.test(assertion.path))
      throw new Error(`Invalid JSON Pointer: ${assertion.path}`);
    if (assertion.operator === "one_of" && !Array.isArray(assertion.expected))
      throw new Error(`one_of expects an array: ${id}`);
  }
  const inputs = expected.input_files.map((path) => {
    const relative = `${id}/${path}`;
    within(root, relative);
    const hash = inventory.files[relative]?.sha256;
    if (!hash) throw new Error(`Unhashed input: ${relative}`);
    const documentType = oracle.documentTypes?.[path];
    if (/\.(?:pdf|jpe?g|docx)$/i.test(path) && !documentType)
      throw new Error(`Missing document type: ${path}`);
    if (documentType && !["bank", "credit_card", "cis"].includes(documentType))
      throw new Error(`Invalid document type: ${path}`);
    return {
      path: relative,
      sha256: hash,
      ...(documentType ? { documentType } : {}),
    };
  });
  return {
    id,
    version: manifest.corpus_version,
    taxYear,
    resultType: descriptor.result_type,
    executor: oracle.executor,
    ...(oracle.runModel === false ? { runModel: false } : {}),
    inputs,
    assertions: oracle.assertions,
    ...(oracle.answers !== undefined ? { answers: oracle.answers } : {}),
    ...(oracle.knownDefect ? { knownDefect: true } : {}),
  };
}

export function listCorpusScenarios(root: string): CorpusScenario[] {
  return manifestFor(root).scenarios.map((scenario) =>
    loadCorpusScenario(root, scenario.id),
  );
}
