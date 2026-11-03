import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { bankSourceLayoutPdf } from "../../test/helpers/bank-source-layout-pdf";
import { sourceStatement } from "../../test/helpers/bank-source-pdf";

const root = resolve("test/fixtures/ai-intake-corpus");
const python = process.env.PDF_PYTHON ?? "python3";
const scenarios = [
  { name: "01-vector-font-empty-pot", reverse: false, omitPot: false },
  { name: "02-vector-font-reverse", reverse: true, omitPot: true },
  {
    name: "03-covered-amount",
    reverse: false,
    omitPot: false,
    negative: "covered",
  },
  {
    name: "04-altered-image",
    reverse: false,
    omitPot: false,
    negative: "altered-image",
  },
];
const manifest = JSON.parse(
  await readFile(join(root, "00-manifest/scenarios.json"), "utf8"),
);
const hashes = JSON.parse(
  await readFile(join(root, "00-manifest/hashes.json"), "utf8"),
);
for (const scenario of scenarios) {
  const id = `13-bank-pdf-graphics/${scenario.name}`,
    dir = join(root, id);
  await mkdir(join(dir, "inputs"), { recursive: true });
  const base = join(dir, "inputs/.synthetic-base.pdf"),
    path = join(dir, "inputs/bank.pdf");
  await writeFile(
    base,
    await bankSourceLayoutPdf({ ...scenario, centered: true }),
  );
  try {
    execFileSync(python, [
      "scripts/ai-corpus/vectorize-bank-fixture.py",
      base,
      path,
      ...(scenario.negative ? ["--negative", scenario.negative] : []),
    ]);
  } finally {
    await rm(base);
  }
  const statement = sourceStatement();
  if (scenario.reverse) statement.transactions.reverse();
  const sha256 = createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
  const expectedSourceResult = scenario.negative
    ? { kind: "rejected", reason: "unsupported_pdf" }
    : { kind: "verified" };
  await writeFile(
    join(dir, "inputs/source.json"),
    `${JSON.stringify({ statement, expectedSourceResult, sha256 }, null, 2)}\n`,
  );
  const expected = {
    scenario_id: id,
    input_files: ["inputs/bank.pdf"],
    source_ground_truth: statement,
    expected_source_result: expectedSourceResult,
    ...(scenario.negative
      ? {
          acceptable_rejection_codes: [
            "unsupported_pdf",
            "declared_unreadable",
          ],
        }
      : {}),
    description:
      "Marked fictional 2026/27 GBP vector-font layout. Internal test only.",
  };
  await writeFile(
    join(dir, "expected.json"),
    `${JSON.stringify(expected, null, 2)}\n`,
  );
  const template = scenario.negative
    ? "06-unknown-monetary-region"
    : "04-information-page";
  const assertions = JSON.parse(
    await readFile(
      join(root, `12-running-balance-statements/${template}/assertions.json`),
      "utf8",
    ),
  );
  for (const assertion of assertions.assertions) {
    if (assertion.path === "/documents/0/sha256") assertion.expected = sha256;
    if (assertion.path === "/documents/0/code")
      assertion.expected = ["unsupported_pdf", "declared_unreadable"];
    const row = /^\/documents\/0\/parsed\/transactions\/(\d+)\/([^/]+)$/.exec(
      assertion.path,
    );
    if (row)
      assertion.expected =
        statement.transactions[Number(row[1])][
          row[2] as keyof (typeof statement.transactions)[number]
        ];
  }
  await writeFile(
    join(dir, "assertions.json"),
    `${JSON.stringify(assertions, null, 2)}\n`,
  );
  await writeFile(
    join(dir, "README.md"),
    `# ${scenario.name}\n\nSYNTHETIC TEST DOCUMENT / NOT A REAL BANK STATEMENT. Fictional identity and transactions; permanent internal fixture for 2026/27.\n\nType3 vector glyphs, opaque graphics, centered wrapped descriptions, signed amounts and complete regulatory-page classification. ${scenario.negative ? `Expected safe rejection with zero categorization proposals: ${scenario.negative}` : "Expected exact source verification and automatic categorization; no invented opening or closing balance."}\n\nRebuild with \`PDF_PYTHON=<PDF tooling Python> npx tsx scripts/ai-corpus/build-pdf-graphics-fixtures.mts\`.\n`,
  );
  if (!manifest.scenarios.some((entry: { id: string }) => entry.id === id))
    manifest.scenarios.push({
      id,
      path: id,
      title: `PDF graphics source validation: ${scenario.name}`,
      result_type: "expected",
      tax_year: "2026/27",
    });
  for (const file of [
    "inputs/bank.pdf",
    "inputs/source.json",
    "expected.json",
    "assertions.json",
    "README.md",
  ]) {
    const bytes = await readFile(join(dir, file));
    hashes.files[`${id}/${file}`] = {
      sha256: createHash("sha256").update(bytes).digest("hex"),
      sizeBytes: bytes.length,
    };
  }
}
manifest.corpus_version = "2.6.0";
hashes.corpus_version = "2.6.0";
const bytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
await writeFile(join(root, "00-manifest/scenarios.json"), bytes);
hashes.files["00-manifest/scenarios.json"] = {
  sha256: createHash("sha256").update(bytes).digest("hex"),
  sizeBytes: bytes.length,
};
await writeFile(
  join(root, "00-manifest/hashes.json"),
  `${JSON.stringify(hashes, null, 2)}\n`,
);
console.log(`${scenarios.length} marked synthetic graphics fixtures generated`);
