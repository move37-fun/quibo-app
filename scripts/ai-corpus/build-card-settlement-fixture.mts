import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderSpecimenPdf } from "./build-van-fixture.mjs";
import { refreshScenarioHashes } from "./refresh-hashes.mjs";

const ID = "04-categorization/02-card-settlement";
const money = (pence: number) => `GBP ${(pence / 100).toFixed(2)}`;

interface Source {
  title: string;
  accountNumberLast4: string;
  statementPeriodStart: string;
  statementPeriodEnd: string;
  opening: number;
  closingPence: number;
  lines: [date: string, description: string, debit: number, credit: number][];
}

export async function buildCardSettlementFixture(root: string): Promise<void> {
  const directory = join(root, ID, "inputs");
  const bank = JSON.parse(
    await readFile(join(directory, "bank-source.json"), "utf8"),
  ) as Source;
  const card = JSON.parse(
    await readFile(join(directory, "card-source.json"), "utf8"),
  ) as Source;
  const bankLines = [
    "SPECIMEN - NOT A REAL CLAIM",
    bank.title,
    `Business current account ending ${bank.accountNumberLast4}`,
    `Statement period ${bank.statementPeriodStart} to ${bank.statementPeriodEnd}`,
    `Opening balance ${money(bank.opening)}`,
    "Date | Description | Money in | Money out",
    ...bank.lines.map(
      ([date, description, moneyIn, moneyOut]) =>
        `${date} | ${description} | ${moneyIn ? money(moneyIn) : ""} | ${moneyOut ? money(moneyOut) : ""}`,
    ),
    `Closing balance ${money(bank.closingPence)}`,
    "Fictional data for Quibo parser tests only.",
  ];
  const cardLines = [
    "SPECIMEN - NOT A REAL CLAIM",
    card.title,
    `Commercial credit card ending ${card.accountNumberLast4}`,
    `Statement period ${card.statementPeriodStart} to ${card.statementPeriodEnd}`,
    `Previous balance ${money(card.opening)}`,
    "Date | Description | Purchase | Payment or credit",
    ...card.lines.map(
      ([date, description, purchase, payment]) =>
        `${date} | ${description} | ${purchase ? money(purchase) : ""} | ${payment ? money(payment) : ""}`,
    ),
    `New balance ${money(card.closingPence)}`,
    "Fictional data for Quibo parser tests only.",
  ];
  await writeFile(join(directory, "bank.pdf"), renderSpecimenPdf(bankLines));
  await writeFile(join(directory, "card.pdf"), renderSpecimenPdf(cardLines));
  await refreshScenarioHashes(root, ID);
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  await buildCardSettlementFixture(resolve("test/fixtures/ai-intake-corpus"));
  process.stdout.write(`${ID}: PDFs and hashes updated\n`);
}
