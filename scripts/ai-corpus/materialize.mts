import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface HashEntry {
  sha256: string;
  sizeBytes: number;
  generated?: boolean;
  recipe?: string;
}

export interface HashInventory {
  corpus_version: string;
  files: Record<string, HashEntry>;
}

export async function readHashInventory(root: string): Promise<HashInventory> {
  return JSON.parse(
    await readFile(join(root, "00-manifest/hashes.json"), "utf8"),
  ) as HashInventory;
}

export function buildAggregatePdf(base: Buffer, targetBytes: number): Buffer {
  const marker = base.lastIndexOf("startxref");
  if (marker < 0) throw new Error("Aggregate PDF recipe has no startxref");
  const xref = base
    .subarray(marker)
    .toString("latin1")
    .match(/^startxref\s+(\d+)/)?.[1];
  if (!xref) throw new Error("Aggregate PDF recipe has no xref offset");
  const trailer = Buffer.from(`\nstartxref\n${xref}\n%%EOF\n`, "latin1");
  const fillerSize = targetBytes - marker - trailer.length;
  if (fillerSize < 2) throw new Error("Aggregate PDF target is too small");
  const filler = Buffer.alloc(fillerSize, 0x41);
  filler[0] = 0x0a;
  filler[1] = 0x25;
  return Buffer.concat([base.subarray(0, marker), filler, trailer]);
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function materializeCorpus(
  root: string,
  options: { largeFiles: boolean },
): Promise<void> {
  if (!options.largeFiles) return;
  const inventory = await readHashInventory(root);
  const recipeCache = new Map<string, Buffer>();
  for (const [relative, entry] of Object.entries(inventory.files)) {
    if (!entry.generated) continue;
    if (!entry.recipe) throw new Error(`Missing recipe for ${relative}`);
    let bytes = recipeCache.get(entry.recipe);
    if (!bytes) {
      bytes = await readFile(join(root, entry.recipe));
      recipeCache.set(entry.recipe, bytes);
    }
    const rendered = buildAggregatePdf(bytes, entry.sizeBytes);
    if (sha256(rendered) !== entry.sha256)
      throw new Error(`Generated hash mismatch: ${relative}`);
    const target = join(root, relative);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, rendered);
  }
}
