import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { validateCorpus } from "../../scripts/ai-corpus/validate.mjs";
import { listCorpusScenarios, loadCorpusScenario } from "./load";

const root = join(process.cwd(), "test/fixtures/ai-intake-corpus");
const temporaryRoots: string[] = [];
afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

it("registers every imported scenario with an executor and a checked assertion", () => {
  const scenarios = listCorpusScenarios(root);
  expect(scenarios).toHaveLength(93);
  expect(new Set(scenarios.map((scenario) => scenario.id)).size).toBe(93);
  expect(scenarios.every((scenario) => scenario.assertions.length > 0)).toBe(
    true,
  );
  expect(scenarios.every((scenario) => scenario.inputs.length > 0)).toBe(true);
});

it("pins the corrected 13-bank and renamed-DOCX upload behavior", () => {
  const bank = loadCorpusScenario(root, "06-hard-failures/count-13-bank");
  expect(bank.executor).toBe("live");
  expect(bank.runModel).toBe(false);
  expect(
    bank.inputs.filter((input) => input.documentType === "bank"),
  ).toHaveLength(13);
  const renamed = loadCorpusScenario(
    root,
    "06-hard-failures/renamed-docx-as-pdf",
  );
  expect(renamed.executor).toBe("upload_rejection");
  expect(renamed.assertions).toContainEqual(
    expect.objectContaining({ path: "/upload/accepted", expected: false }),
  );
});

it("registers every synthetic UK provider statement and explicitly rejects non-GBP samples", () => {
  const providers = [
    "bank-of-scotland",
    "barclays",
    "first-direct",
    "halifax",
    "handelsbanken",
    "hsbc",
    "ifast-global-bank",
    "kroo-bank",
    "lloyds",
    "metro-bank",
    "monzo",
    "nationwide",
    "natwest",
    "revolut",
    "royal-bank-of-scotland",
    "skrill",
    "standard-chartered",
    "starling-bank",
    "the-co-operative-bank",
    "ulster-bank",
    "virgin-money",
    "wise",
  ];
  for (const provider of providers) {
    const scenario = loadCorpusScenario(
      root,
      `10-uk-bank-statements/${provider}`,
    );
    expect(scenario.executor).toBe("live");
    expect(scenario.inputs).toHaveLength(1);
    expect(scenario.inputs[0]?.documentType).toBe("bank");
  }
  for (const provider of [
    "ifast-global-bank",
    "skrill",
    "standard-chartered",
    "wise",
  ]) {
    const scenario = loadCorpusScenario(
      root,
      `10-uk-bank-statements/${provider}`,
    );
    expect(scenario.assertions).toContainEqual(
      expect.objectContaining({
        path: "/documents/0/code",
        operator: "eq",
        expected: "unsupported_currency",
      }),
    );
  }

  const safeRejects = [
    "bank-of-scotland",
    "handelsbanken",
    "halifax",
    "the-co-operative-bank",
    "kroo-bank",
    "metro-bank",
    "monzo",
    "nationwide",
    "royal-bank-of-scotland",
  ];
  for (const provider of safeRejects) {
    const scenario = loadCorpusScenario(
      root,
      `10-uk-bank-statements/${provider}`,
    );
    expect(scenario.assertions).toContainEqual(
      expect.objectContaining({
        path: "/runStatus",
        operator: "eq",
        expected: "failed",
      }),
    );
    expect(scenario.assertions).toContainEqual(
      expect.objectContaining({
        path: "/proposalCount",
        operator: "eq",
        expected: 0,
      }),
    );
  }

  const processableStatements = [
    "barclays",
    "first-direct",
    "hsbc",
    "lloyds",
    "natwest",
    "revolut",
    "starling-bank",
    "ulster-bank",
    "virgin-money",
  ];
  for (const provider of processableStatements) {
    const scenario = loadCorpusScenario(
      root,
      `10-uk-bank-statements/${provider}`,
    );
    expect(scenario.assertions).toContainEqual(
      expect.objectContaining({
        path: "/runStatus",
        operator: "eq",
        expected: "completed",
        sourcePath:
          "expected.json#/source_ground_truth/expected_processability",
      }),
    );
  }
});

it.each(["2024/25", "2026/27"])(
  "uses scenario-specific test year %s",
  async (taxYear) => {
    const temporary = await mkdtemp(join(tmpdir(), "quibo-oracle-tax-year-"));
    temporaryRoots.push(temporary);
    await cp(root, temporary, { recursive: true });
    const manifestPath = join(temporary, "00-manifest/scenarios.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    manifest.scenarios[0].tax_year = taxYear;
    await writeFile(manifestPath, JSON.stringify(manifest));

    expect(
      loadCorpusScenario(
        temporary,
        "01-full-journey/01-twelve-month-extraction",
      ).taxYear,
    ).toBe(taxYear);
    expect(
      loadCorpusScenario(temporary, "02-parser-formats/01-clean-bank-card-cis")
        .taxYear,
    ).toBe("2025/26");
  },
);

it("labels the known wrong-year coverage gap instead of counting it as a pass", () => {
  const scenario = loadCorpusScenario(root, "03-reconciliation/wrong-year-set");
  expect(scenario.knownDefect).toBe(true);
  expect(scenario.assertions).toContainEqual(
    expect.objectContaining({ path: "/runStatus", expected: "completed" }),
  );
});

it("gives every model probe an assertion tied to a human source, not model output", () => {
  const probes = listCorpusScenarios(root).filter(
    (scenario) => scenario.resultType === "live_model_probe",
  );
  expect(probes).toHaveLength(30);
  for (const probe of probes) {
    expect(
      probe.assertions.some(
        (assertion) =>
          assertion.sourcePath &&
          !assertion.sourcePath.includes("model_output"),
      ),
    ).toBe(true);
  }
  const scan = loadCorpusScenario(
    root,
    "02-parser-formats/02-scanned-image-only",
  );
  expect(scan.assertions).toContainEqual(
    expect.objectContaining({
      path: "/documents/0/parsed/closingBalancePence",
      expected: 583000,
    }),
  );
});

it("rejects an unsupported assertion operator and duplicate scenario IDs", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "quibo-oracle-"));
  temporaryRoots.push(temporary);
  await cp(root, temporary, { recursive: true });
  const path = join(
    temporary,
    "06-hard-failures/count-13-bank/assertions.json",
  );
  const assertions = JSON.parse(await readFile(path, "utf8"));
  assertions.assertions[0].operator = "guess";
  await writeFile(path, JSON.stringify(assertions));
  expect(() =>
    loadCorpusScenario(temporary, "06-hard-failures/count-13-bank"),
  ).toThrow("Unknown assertion operator");
  const manifestPath = join(temporary, "00-manifest/scenarios.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.scenarios.push(manifest.scenarios[0]);
  await writeFile(manifestPath, JSON.stringify(manifest));
  expect(() => listCorpusScenarios(temporary)).toThrow("Duplicate scenario ID");
});

it("rejects a PDF whose statement family was omitted from its oracle", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "quibo-oracle-family-"));
  temporaryRoots.push(temporary);
  await cp(root, temporary, { recursive: true });
  const path = join(
    temporary,
    "02-parser-formats/01-clean-bank-card-cis/assertions.json",
  );
  const oracle = JSON.parse(await readFile(path, "utf8"));
  delete oracle.documentTypes["inputs/cis.pdf"];
  await writeFile(path, JSON.stringify(oracle));
  expect(() =>
    loadCorpusScenario(temporary, "02-parser-formats/01-clean-bank-card-cis"),
  ).toThrow("Missing document type: inputs/cis.pdf");
});

it("makes static corpus validation fail for an assertionless scenario", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "quibo-oracle-empty-"));
  temporaryRoots.push(temporary);
  await cp(root, temporary, { recursive: true });
  const relative = "06-hard-failures/count-13-bank/assertions.json";
  const path = join(temporary, relative);
  const oracle = JSON.parse(await readFile(path, "utf8"));
  oracle.assertions = [];
  const revised = JSON.stringify(oracle);
  await writeFile(path, revised);
  const inventoryPath = join(temporary, "00-manifest/hashes.json");
  const inventory = JSON.parse(await readFile(inventoryPath, "utf8"));
  inventory.files[relative].sha256 = (await import("node:crypto"))
    .createHash("sha256")
    .update(revised)
    .digest("hex");
  inventory.files[relative].sizeBytes = Buffer.byteLength(revised);
  await writeFile(inventoryPath, JSON.stringify(inventory));
  const result = await validateCorpus(temporary);
  expect(result.errors).toContain(
    "Oracle invalid: 06-hard-failures/count-13-bank: No executable assertions",
  );
});

it("requires categorization of valid partial coverage without accepting missing balance evidence", () => {
  const gap = loadCorpusScenario(root, "03-reconciliation/gap-set");
  for (const [path, expected] of [
    ["/runStatus", "completed"],
    ["/proposalCount", 3],
    ["/batchCodes", []],
  ] as const) {
    expect(gap.assertions).toContainEqual(
      expect.objectContaining({ path, operator: "eq", expected }),
    );
  }
  for (const provider of ["halifax", "the-co-operative-bank"]) {
    const source = loadCorpusScenario(
      root,
      `10-uk-bank-statements/${provider}`,
    );
    expect(source.assertions).toContainEqual(
      expect.objectContaining({ path: "/documents/0/code" }),
    );
  }
});
