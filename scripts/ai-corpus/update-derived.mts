/** Recompute reviewed financial inputs into candidate assertions, never live oracles. */

import { readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { TaxRegion } from "../../config/tax-rates.js";
import {
  answersForDecisions,
  type CorpusDecision,
  runCustomerAssertions,
} from "../../lib/ai-corpus/customer-flow.js";
import { listCorpusScenarios } from "../../lib/ai-corpus/load.js";
import type { CorpusScenario } from "../../lib/ai-corpus/types.js";
import type { Disposition } from "../../lib/dispositions/store.js";
import { matchCardBillPayment } from "../../lib/expense-categorize/card-bill-payment.js";
import { normalizeNarrative } from "../../lib/expense-categorize/merchant.js";
import { asProposal } from "../../lib/expense-categorize/types.js";
import type { Answer } from "../../lib/live-questions/types.js";
import { readHashInventory, sha256 } from "./materialize.mjs";
import { writeAtomic } from "./report.mjs";

type Actual = {
  customer: { confirmedPence: number; recompute: Record<string, unknown> };
};
type CalculationOverride = (scenario: CorpusScenario, actual: Actual) => Actual;
const DERIVED_PATH =
  /^\/customer\/(?:confirmedPence|recompute\/(?:status|box9|box20|box25|overpaidPence|outstandingCount))$/;

function pointer(root: unknown, path: string): unknown {
  let value: unknown = root;
  for (const token of path.slice(1).split("/")) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, token))
      throw new Error(`Derived financial value missing: ${path}`);
    value = (value as Record<string, unknown>)[token];
  }
  return value;
}

async function financialActual(
  root: string,
  scenario: CorpusScenario,
): Promise<Actual> {
  const expected = JSON.parse(
    await readFile(join(root, scenario.id, "expected.json"), "utf8"),
  ) as {
    source_ground_truth: {
      bank?: {
        transactions?: {
          date: string;
          description: string;
          moneyOutPence: number | null;
        }[];
        lines?: [string, string, number, number][];
      };
      card?: {
        transactions?: {
          date: string;
          description: string;
          purchasePence: number | null;
        }[];
        lines?: [string, string, number, number][];
      };
    };
  };
  const script = scenario.answers as {
    answers: Answer[];
    decisions: CorpusDecision[];
    dispositions?: Disposition[];
    region: TaxRegion;
  };
  if (!script?.answers || !script?.decisions || !script.region)
    throw new Error(`No reviewed financial answer script: ${scenario.id}`);
  const decisions = new Map(
    script.decisions.map((decision) => [decision.merchantKey, decision]),
  );
  const payments = [
    ...(expected.source_ground_truth.bank?.transactions ?? [])
      .filter((tx) => tx.moneyOutPence !== null)
      .map((tx) => ({
        date: tx.date,
        description: tx.description,
        amount: tx.moneyOutPence as number,
      })),
    ...(expected.source_ground_truth.bank?.lines ?? [])
      .filter(([, , , moneyOut]) => moneyOut > 0)
      .map(([date, description, , amount]) => ({ date, description, amount })),
    ...(expected.source_ground_truth.card?.transactions ?? [])
      .filter((tx) => tx.purchasePence !== null)
      .map((tx) => ({
        date: tx.date,
        description: tx.description,
        amount: tx.purchasePence as number,
      })),
    ...(expected.source_ground_truth.card?.lines ?? [])
      .filter(([, , purchase]) => purchase > 0)
      .map(([date, description, amount]) => ({ date, description, amount })),
  ];
  const proposals = payments.map((tx) => {
    const merchantKey = normalizeNarrative(tx.description);
    const decision = decisions.get(merchantKey);
    const group = {
      merchantKey,
      exampleDescription: tx.description,
      totalPence: tx.amount,
      lines: [
        {
          date: tx.date,
          description: tx.description,
          moneyOutPence: tx.amount,
        },
      ],
    };
    const cardBillMatch = matchCardBillPayment(group);
    if (!decision && !cardBillMatch)
      throw new Error(`No reviewed disposition for ${merchantKey}`);
    return asProposal({
      group,
      outcome: decision
        ? {
            kind: "proposed" as const,
            category: decision.category ?? ("motor_and_fuel" as const),
            confidence: "high" as const,
            reason: "Reviewed fixture category",
          }
        : {
            kind: "never_allowable" as const,
            matched: cardBillMatch as string,
          },
    });
  });
  const result = runCustomerAssertions({
    scenario: { ...scenario, assertions: [] },
    proposals,
    answers: [
      ...script.answers,
      ...answersForDecisions(proposals, script.decisions),
    ],
    taxYear: scenario.taxYear,
    region: script.region,
    dispositions: new Map(
      (script.dispositions ?? []).map((item) => [item.lineKey, item]),
    ),
  });
  return result.actual as Actual;
}

export async function updateDerived(
  root: string,
  outputDir: string,
  options: { calculate?: CalculationOverride } = {},
): Promise<{ changedFiles: string[]; diffPath: string }> {
  const source = resolve(root);
  const destination = resolve(outputDir);
  if (destination === source || destination.startsWith(`${source}/`))
    throw new Error("Candidate output must be outside the checked-in corpus");
  const changedFiles: string[] = [];
  const diffs: {
    scenarioId: string;
    path: string;
    before: unknown;
    after: unknown;
  }[] = [];
  for (const scenario of listCorpusScenarios(source)) {
    const financial = scenario.assertions.filter((assertion) =>
      DERIVED_PATH.test(assertion.path),
    );
    if (!financial.length) continue;
    const path = join(source, scenario.id, "assertions.json");
    const document = JSON.parse(await readFile(path, "utf8")) as {
      assertions: { path: string; expected: unknown }[];
      [key: string]: unknown;
    };
    const actual = await financialActual(source, scenario);
    const candidate = options.calculate?.(scenario, actual) ?? actual;
    for (const assertion of document.assertions) {
      if (!DERIVED_PATH.test(assertion.path)) continue;
      const next = pointer(candidate, assertion.path);
      if (isDeepStrictEqual(assertion.expected, next)) continue;
      diffs.push({
        scenarioId: scenario.id,
        path: assertion.path,
        before: assertion.expected,
        after: next,
      });
      assertion.expected = next;
    }
    if (diffs.some((diff) => diff.scenarioId === scenario.id)) {
      const relativePath = relative(source, path);
      await writeAtomic(
        join(destination, relativePath),
        `${JSON.stringify(document, null, 2)}\n`,
      );
      changedFiles.push(relativePath);
    }
  }
  if (changedFiles.length) {
    const inventory = await readHashInventory(source);
    for (const path of changedFiles) {
      const bytes = await readFile(join(destination, path));
      if (!inventory.files[path])
        throw new Error(`Untracked candidate artifact: ${path}`);
      inventory.files[path] = {
        ...inventory.files[path],
        sha256: sha256(bytes),
        sizeBytes: bytes.length,
      };
    }
    await writeAtomic(
      join(destination, "00-manifest/hashes.json"),
      `${JSON.stringify(inventory, null, 2)}\n`,
    );
    changedFiles.push("00-manifest/hashes.json");
  }
  const diffPath = join(destination, "diff.json");
  await writeAtomic(diffPath, `${JSON.stringify(diffs, null, 2)}\n`);
  return { changedFiles, diffPath };
}

if (
  process.argv[1] &&
  import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href
) {
  const root = resolve(process.argv[2] ?? "test/fixtures/ai-intake-corpus");
  const output = resolve(
    process.argv[3] ?? ".superpowers/corpus-derived-candidates",
  );
  updateDerived(root, output)
    .then((result) => {
      process.stdout.write(
        `${result.changedFiles.length} candidate baseline files; ${result.diffPath}\n`,
      );
    })
    .catch((error) => {
      process.stderr.write(
        `${error instanceof Error ? error.message : String(error)}\n`,
      );
      process.exitCode = 1;
    });
}
