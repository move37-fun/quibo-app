import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ID = "09-van-finance/01-bank-card-payments";
const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const money = (pence: number) => `GBP ${(pence / 100).toFixed(2)}`;

/** Minimal text PDF with stable object order, bytes and xref offsets. */
export function renderSpecimenPdf(lines: readonly string[]): Buffer {
  const escaped = lines.map((line) =>
    line.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)"),
  );
  const stream = `BT\n/F1 9 Tf\n50 785 Td\n${escaped.map((line, index) => `${index ? "0 -16 Td\n" : ""}(${line}) Tj`).join("\n")}\nET\n`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}endstream`,
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1))
    body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

export async function buildVanFixture(root: string): Promise<void> {
  const directory = join(root, ID);
  const expected = JSON.parse(
    await readFile(join(directory, "expected.json"), "utf8"),
  ) as {
    source_ground_truth: {
      bank: {
        accountLabel: string;
        accountNumberLast4: string;
        periodStart: string;
        periodEnd: string;
        openingBalancePence: number;
        closingBalancePence: number;
        transactions: {
          date: string;
          description: string;
          moneyInPence: number | null;
          moneyOutPence: number | null;
        }[];
      };
      card: {
        accountLabel: string;
        cardNumberLast4: string;
        periodStart: string;
        periodEnd: string;
        previousBalancePence: number;
        newBalancePence: number;
        transactions: {
          date: string;
          description: string;
          purchasePence: number | null;
          paymentOrCreditPence: number | null;
        }[];
      };
    };
  };
  const { bank, card } = expected.source_ground_truth;
  const bankLines = [
    "SPECIMEN - NOT A REAL CLAIM",
    "SPECIMEN BANK STATEMENT - BUSINESS CURRENT ACCOUNT",
    bank.accountLabel,
    `Account ending ${bank.accountNumberLast4}`,
    `Period ${bank.periodStart} to ${bank.periodEnd}`,
    `Opening balance ${money(bank.openingBalancePence)}`,
    "Date | Description | Money in | Money out",
    ...bank.transactions.map(
      (tx) =>
        `${tx.date} | ${tx.description} | ${tx.moneyInPence === null ? "" : money(tx.moneyInPence)} | ${tx.moneyOutPence === null ? "" : money(tx.moneyOutPence)}`,
    ),
    `Closing balance ${money(bank.closingBalancePence)}`,
    "Fictional data for Quibo parser tests only.",
  ];
  const cardLines = [
    "SPECIMEN - NOT A REAL CLAIM",
    "SPECIMEN CREDIT CARD STATEMENT",
    card.accountLabel,
    `Card ending ${card.cardNumberLast4}`,
    `Period ${card.periodStart} to ${card.periodEnd}`,
    `Previous balance ${money(card.previousBalancePence)}`,
    "Date | Description | Purchase | Payment or credit",
    ...card.transactions.map(
      (tx) =>
        `${tx.date} | ${tx.description} | ${tx.purchasePence === null ? "" : money(tx.purchasePence)} | ${tx.paymentOrCreditPence === null ? "" : money(tx.paymentOrCreditPence)}`,
    ),
    `New balance ${money(card.newBalancePence)}`,
    "Fictional data for Quibo parser tests only.",
  ];
  const output = [
    ["inputs/bank.pdf", renderSpecimenPdf(bankLines)],
    ["inputs/card.pdf", renderSpecimenPdf(cardLines)],
  ] as const;
  for (const [relative, bytes] of output) {
    const path = join(directory, relative);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
  const manifestPath = join(root, "00-manifest/scenarios.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
    scenarios: {
      id: string;
      title: string;
      path: string;
      result_type: string;
    }[];
  };
  if (!manifest.scenarios.some((scenario) => scenario.id === ID))
    manifest.scenarios.push({
      id: ID,
      title: `${expected.source_ground_truth.bank.accountLabel} - financed van`,
      path: ID,
      result_type: "expected",
    });
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const hashesPath = join(root, "00-manifest/hashes.json");
  const inventory = JSON.parse(await readFile(hashesPath, "utf8")) as {
    files: Record<string, { sha256: string; sizeBytes: number }>;
  };
  for (const relative of [
    "expected.json",
    "assertions.json",
    "README.md",
    "inputs/mileage-answers.json",
    "inputs/bank.pdf",
    "inputs/card.pdf",
  ]) {
    const bytes = await readFile(join(directory, relative));
    inventory.files[`${ID}/${relative}`] = {
      sha256: hash(bytes),
      sizeBytes: bytes.length,
    };
  }
  const manifestBytes = await readFile(manifestPath);
  inventory.files["00-manifest/scenarios.json"] = {
    sha256: hash(manifestBytes),
    sizeBytes: manifestBytes.length,
  };
  inventory.files = Object.fromEntries(
    Object.entries(inventory.files).sort(([a], [b]) => a.localeCompare(b)),
  );
  await writeFile(hashesPath, `${JSON.stringify(inventory, null, 2)}\n`);
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  await buildVanFixture(resolve("test/fixtures/ai-intake-corpus"));
  process.stdout.write(`${ID}: PDFs and hashes updated\n`);
}
