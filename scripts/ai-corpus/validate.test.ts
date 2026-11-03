import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { validateCorpus } from "./validate.mjs";

const source = join(process.cwd(), "test/fixtures/ai-intake-corpus");
const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

it("registers all 97 scenarios and verifies every source or generated PDF", async () => {
  const result = await validateCorpus(source);
  expect(result.errors).toEqual([]);
  expect(new Set(result.scenarioIds).size).toBe(97);
  const inventory = JSON.parse(
    await readFile(join(source, "00-manifest/hashes.json"), "utf8"),
  ) as { files: Record<string, { sha256: string; generated?: boolean }> };
  const pdfs = Object.keys(inventory.files).filter(
    (path) => path.endsWith(".pdf") && !path.startsWith("00-manifest/recipes/"),
  );
  expect(pdfs).toHaveLength(195);
  expect(
    Object.keys(inventory.files).filter((path) => path.endsWith(".jpg")),
  ).toHaveLength(1);
  expect(pdfs.filter((path) => inventory.files[path]?.generated)).toHaveLength(
    7,
  );
});

it("reports changed fixture bytes rather than trusting a filename", async () => {
  const root = await mkdtemp(join(tmpdir(), "quibo-corpus-check-"));
  temporaryRoots.push(root);
  await cp(source, root, { recursive: true });
  const path = join(
    root,
    "02-parser-formats/01-clean-bank-card-cis/inputs/bank.pdf",
  );
  const before = await readFile(path);
  await writeFile(path, Buffer.concat([before, Buffer.from("tampered")]));
  const result = await validateCorpus(root);
  expect(result.errors).toContain(
    "Hash mismatch: 02-parser-formats/01-clean-bank-card-cis/inputs/bank.pdf",
  );
});

it("rejects a source balance that no longer matches its transactions even when rehashed", async () => {
  const root = await mkdtemp(join(tmpdir(), "quibo-corpus-arithmetic-"));
  temporaryRoots.push(root);
  await cp(source, root, { recursive: true });
  const relative = "01-full-journey/01-twelve-month-extraction/expected.json";
  const path = join(root, relative);
  const expected = JSON.parse(await readFile(path, "utf8"));
  expected.source_ground_truth.bank[0].closingBalancePence += 1;
  const revised = `${JSON.stringify(expected, null, 2)}\n`;
  await writeFile(path, revised);
  const inventoryPath = join(root, "00-manifest/hashes.json");
  const inventory = JSON.parse(await readFile(inventoryPath, "utf8"));
  inventory.files[relative].sha256 = createHash("sha256")
    .update(revised)
    .digest("hex");
  inventory.files[relative].sizeBytes = Buffer.byteLength(revised);
  await writeFile(inventoryPath, JSON.stringify(inventory, null, 2));
  const result = await validateCorpus(root);
  expect(result.errors).toContain("Bank statement 1 does not reconcile");
});

it("rejects a card settlement source that differs from its reviewed ground truth", async () => {
  const root = await mkdtemp(join(tmpdir(), "quibo-corpus-card-source-"));
  temporaryRoots.push(root);
  await cp(source, root, { recursive: true });
  const relative =
    "04-categorization/02-card-settlement/inputs/bank-source.json";
  const path = join(root, relative);
  const bank = JSON.parse(await readFile(path, "utf8"));
  bank.opening += 1;
  const revised = `${JSON.stringify(bank, null, 2)}\n`;
  await writeFile(path, revised);
  const inventoryPath = join(root, "00-manifest/hashes.json");
  const inventory = JSON.parse(await readFile(inventoryPath, "utf8"));
  inventory.files[relative].sha256 = createHash("sha256")
    .update(revised)
    .digest("hex");
  inventory.files[relative].sizeBytes = Buffer.byteLength(revised);
  await writeFile(inventoryPath, JSON.stringify(inventory, null, 2));
  const result = await validateCorpus(root);
  expect(result.errors).toContain(
    "Card settlement bank source differs from reviewed ground truth",
  );
});

it("rejects a current-bank ledger mismatch even if its bytes are accepted", async () => {
  const root = await mkdtemp(join(tmpdir(), "quibo-current-ledger-"));
  temporaryRoots.push(root);
  await cp(source, root, { recursive: true });
  const relative = "11-current-bank-statements/barclays/inputs/source.json";
  const path = join(root, relative);
  const ledger = JSON.parse(await readFile(path, "utf8"));
  ledger.closingBalancePence += 1;
  const revised = JSON.stringify(ledger);
  await writeFile(path, revised);
  const inventoryPath = join(root, "00-manifest/hashes.json");
  const inventory = JSON.parse(await readFile(inventoryPath, "utf8"));
  inventory.files[relative] = {
    sha256: createHash("sha256").update(revised).digest("hex"),
    sizeBytes: Buffer.byteLength(revised),
  };
  await writeFile(inventoryPath, JSON.stringify(inventory));
  const result = await validateCorpus(root);
  expect(result.errors).toContain(
    "11-current-bank-statements/barclays does not reconcile",
  );
});
