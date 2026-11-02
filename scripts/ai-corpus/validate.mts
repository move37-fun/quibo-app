import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { loadCorpusScenario } from "../../lib/ai-corpus/load.js";
import {
  buildAggregatePdf,
  readHashInventory,
  sha256,
} from "./materialize.mjs";

interface Manifest {
  corpus_version: string;
  tax_year: string;
  scenarios: { id: string; path: string }[];
}

interface BankTruth {
  openingBalancePence: number;
  closingBalancePence: number;
  transactions: { moneyInPence: number | null; moneyOutPence: number | null }[];
}

interface CardTruth {
  previousBalancePence: number;
  newBalancePence: number;
  transactions: {
    purchasePence: number | null;
    paymentOrCreditPence: number | null;
  }[];
}

function checkBankArithmetic(
  bank: BankTruth,
  label: string,
  errors: string[],
): void {
  const incoming = bank.transactions.reduce(
    (sum, tx) => sum + (tx.moneyInPence ?? 0),
    0,
  );
  const outgoing = bank.transactions.reduce(
    (sum, tx) => sum + (tx.moneyOutPence ?? 0),
    0,
  );
  if (
    bank.openingBalancePence + incoming - outgoing !==
    bank.closingBalancePence
  )
    errors.push(`${label} does not reconcile`);
}

async function checkSourceArithmetic(
  root: string,
  errors: string[],
): Promise<void> {
  const full = JSON.parse(
    await readFile(
      join(root, "01-full-journey/01-twelve-month-extraction/expected.json"),
      "utf8",
    ),
  ) as {
    source_ground_truth: {
      bank: BankTruth[];
      card: CardTruth[];
      cis: { statements: { grossPence: number; deductedPence: number }[] };
    };
  };
  const { bank, card, cis } = full.source_ground_truth;
  if (bank.length !== 12 || card.length !== 12 || cis.statements.length !== 12)
    errors.push("Full-year specimen must have 12 statements per family");
  if (
    bank.reduce((sum, statement) => sum + statement.transactions.length, 0) !==
    95
  )
    errors.push("Bank corpus must contain 95 transactions");
  if (
    cis.statements.reduce((sum, statement) => sum + statement.grossPence, 0) !==
    4_200_000
  )
    errors.push("CIS gross total mismatch");
  if (
    cis.statements.reduce(
      (sum, statement) => sum + statement.deductedPence,
      0,
    ) !== 840_000
  )
    errors.push("CIS deduction total mismatch");
  for (const [index, statement] of bank.entries()) {
    checkBankArithmetic(statement, `Bank statement ${index + 1}`, errors);
    if (
      index &&
      bank[index - 1]?.closingBalancePence !== statement.openingBalancePence
    )
      errors.push(`Bank statement ${index + 1} does not chain`);
  }
  for (const [index, statement] of card.entries()) {
    const purchases = statement.transactions.reduce(
      (sum, tx) => sum + (tx.purchasePence ?? 0),
      0,
    );
    const credits = statement.transactions.reduce(
      (sum, tx) => sum + (tx.paymentOrCreditPence ?? 0),
      0,
    );
    if (
      statement.previousBalancePence + purchases - credits !==
      statement.newBalancePence
    )
      errors.push(`Card statement ${index + 1} does not reconcile`);
    if (
      index &&
      card[index - 1]?.newBalancePence !== statement.previousBalancePence
    )
      errors.push(`Card statement ${index + 1} does not chain`);
  }

  const balanceForward = JSON.parse(
    await readFile(
      join(root, "02-parser-formats/06-balance-forward-bank/expected.json"),
      "utf8",
    ),
  ) as { source_ground_truth: BankTruth[] };
  if (balanceForward.source_ground_truth.length !== 12)
    errors.push("Balance-forward corpus must have 12 bank statements");
  if (
    balanceForward.source_ground_truth.reduce(
      (sum, statement) => sum + statement.transactions.length,
      0,
    ) !== 349
  )
    errors.push("Balance-forward corpus must contain 349 payments");
  for (const [
    index,
    statement,
  ] of balanceForward.source_ground_truth.entries()) {
    checkBankArithmetic(
      statement,
      `Balance-forward bank statement ${index + 1}`,
      errors,
    );
    if (
      index &&
      balanceForward.source_ground_truth[index - 1]?.closingBalancePence !==
        statement.openingBalancePence
    )
      errors.push(`Balance-forward bank statement ${index + 1} does not chain`);
  }
}

async function checkCardSettlementSources(
  root: string,
  errors: string[],
): Promise<void> {
  const directory = join(root, "04-categorization/02-card-settlement");
  const expected = JSON.parse(
    await readFile(join(directory, "expected.json"), "utf8"),
  ) as { source_ground_truth: Record<string, unknown> };
  for (const family of ["bank", "card"] as const) {
    const source = JSON.parse(
      await readFile(join(directory, `inputs/${family}-source.json`), "utf8"),
    );
    if (!isDeepStrictEqual(source, expected.source_ground_truth[family]))
      errors.push(
        `Card settlement ${family} source differs from reviewed ground truth`,
      );
  }
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

export async function validateCorpus(
  root: string,
): Promise<{ scenarioIds: string[]; errors: string[] }> {
  const errors: string[] = [];
  const manifest = JSON.parse(
    await readFile(join(root, "00-manifest/scenarios.json"), "utf8"),
  ) as Manifest;
  const inventory = await readHashInventory(root);
  const scenarioIds = manifest.scenarios.map((scenario) => scenario.id);
  if (manifest.corpus_version !== inventory.corpus_version)
    errors.push("Corpus and hash inventory versions differ");
  if (new Set(scenarioIds).size !== scenarioIds.length)
    errors.push("Duplicate scenario ID");
  for (const scenario of manifest.scenarios) {
    if (scenario.id !== scenario.path)
      errors.push(`Scenario path differs from ID: ${scenario.id}`);
    const expectedPath = join(root, scenario.path, "expected.json");
    if (!(await exists(expectedPath))) {
      errors.push(`Missing expected.json: ${scenario.id}`);
      continue;
    }
    const expected = JSON.parse(await readFile(expectedPath, "utf8")) as {
      scenario_id?: string;
      input_files?: string[];
    };
    if (expected.scenario_id !== scenario.id)
      errors.push(`Expected ID mismatch: ${scenario.id}`);
    if (!expected.input_files?.length) errors.push(`No inputs: ${scenario.id}`);
    for (const input of expected.input_files ?? []) {
      const relative = `${scenario.path}/${input}`;
      if (!inventory.files[relative])
        errors.push(`Unhashed input: ${relative}`);
    }
    try {
      loadCorpusScenario(root, scenario.id);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "unknown error";
      errors.push(
        `Oracle invalid: ${scenario.id}: ${detail.replace(`: ${scenario.id}`, "")}`,
      );
    }
  }
  const recipes = new Map<string, Buffer>();
  for (const [relative, entry] of Object.entries(inventory.files)) {
    try {
      const path = join(root, relative);
      let bytes: Buffer;
      if (entry.generated && !(await exists(path))) {
        if (!entry.recipe) throw new Error("missing recipe");
        let recipe = recipes.get(entry.recipe);
        if (!recipe) {
          recipe = await readFile(join(root, entry.recipe));
          recipes.set(entry.recipe, recipe);
        }
        bytes = buildAggregatePdf(recipe, entry.sizeBytes);
      } else {
        bytes = await readFile(path);
      }
      if (bytes.length !== entry.sizeBytes || sha256(bytes) !== entry.sha256)
        errors.push(`Hash mismatch: ${relative}`);
      if (
        relative.endsWith(".pdf") &&
        !relative.endsWith("renamed-docx-as.pdf") &&
        !relative.endsWith("zero-byte.pdf") &&
        !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))
      )
        errors.push(`Invalid PDF header: ${relative}`);
    } catch {
      errors.push(`Missing or unreadable: ${relative}`);
    }
  }
  // Rehashing bytes accepts an edit, not its financial meaning. Keep generated
  // current-year ledgers tied to independently reviewed expected source facts.
  for (const scenario of manifest.scenarios.filter((s) =>
    s.id.startsWith("11-current-bank-statements/"),
  )) {
    const bank = JSON.parse(
      await readFile(join(root, scenario.path, "inputs/source.json"), "utf8"),
    ) as BankTruth;
    const expected = JSON.parse(
      await readFile(join(root, scenario.path, "expected.json"), "utf8"),
    );
    checkBankArithmetic(bank, scenario.id, errors);
    if (!isDeepStrictEqual(bank, expected.source_ground_truth))
      errors.push(`${scenario.id} differs from reviewed ground truth`);
  }
  await checkSourceArithmetic(root, errors);
  await checkCardSettlementSources(root, errors);
  return { scenarioIds, errors };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root =
    process.argv[2] ?? join(process.cwd(), "test/fixtures/ai-intake-corpus");
  const result = await validateCorpus(root);
  process.stdout.write(
    `${result.scenarioIds.length} scenarios; ${result.errors.length} errors\n`,
  );
  for (const error of result.errors) process.stderr.write(`${error}\n`);
  if (result.errors.length) process.exitCode = 1;
}
