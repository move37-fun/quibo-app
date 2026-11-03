import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  bankSourcePdf,
  sourceStatement,
} from "../../test/helpers/bank-source-pdf";

const root = resolve(
  "test/fixtures/ai-intake-corpus/12-running-balance-statements",
);
const cases = [
  { id: "01-separate-columns", options: {} },
  { id: "02-signed-reverse", options: { signed: true }, reverse: true },
  {
    id: "03-headerless-continuation",
    options: { rowsPerPage: 2, headerlessContinuation: true },
  },
  { id: "04-information-page", options: { informationPage: true } },
  {
    id: "05-page-gap",
    options: { rowsPerPage: 2, pageNumbers: [1, 3, 3] },
    rejection: "incomplete_pages",
  },
  {
    id: "06-unknown-monetary-region",
    options: { extraMoney: true },
    rejection: "unsupported_layout",
  },
  {
    id: "07-unclassified-page",
    options: { blankPage: true },
    rejection: "unsupported_layout",
  },
  {
    id: "08-no-period",
    options: { omitPeriod: true },
    rejection: "missing_source_identity",
  },
];
for (const scenario of cases) {
  const dir = resolve(root, scenario.id, "inputs");
  await mkdir(dir, { recursive: true });
  const statement = sourceStatement();
  if (scenario.reverse) statement.transactions.reverse();
  const pdf = await bankSourcePdf(statement, scenario.options);
  await writeFile(resolve(dir, "bank.pdf"), pdf);
  await writeFile(
    resolve(dir, "source.json"),
    `${JSON.stringify({ statement, expectedSourceResult: scenario.rejection ? { kind: "rejected", reason: scenario.rejection } : { kind: "verified" }, sha256: createHash("sha256").update(pdf).digest("hex") }, null, 2)}\n`,
  );
}
process.stdout.write(
  `${cases.length} synthetic running-balance PDFs written\n`,
);
