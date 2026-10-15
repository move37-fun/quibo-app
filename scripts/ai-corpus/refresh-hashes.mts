/** Refresh bytes only after a human has reviewed changed specimen source facts. */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readHashInventory, sha256 } from "./materialize.mjs";
import { writeAtomic } from "./report.mjs";

export async function refreshScenarioHashes(
  root: string,
  id: string,
): Promise<string[]> {
  if (
    !id ||
    id.startsWith("/") ||
    id.split("/").some((part) => part === ".." || !part)
  )
    throw new Error("Invalid corpus scenario ID");
  const manifest = JSON.parse(
    await readFile(join(root, "00-manifest/scenarios.json"), "utf8"),
  ) as { scenarios: { id: string }[] };
  if (!manifest.scenarios.some((scenario) => scenario.id === id))
    throw new Error(`Unknown corpus scenario: ${id}`);
  const inventory = await readHashInventory(root);
  const changed: string[] = [];
  for (const [path, entry] of Object.entries(inventory.files)) {
    if (!path.startsWith(`${id}/`)) continue;
    let bytes: Buffer;
    try {
      bytes = await readFile(join(root, path));
    } catch (error) {
      if (entry.generated && (error as NodeJS.ErrnoException).code === "ENOENT")
        continue;
      throw error;
    }
    const next = sha256(bytes);
    if (entry.sha256 === next && entry.sizeBytes === bytes.length) continue;
    inventory.files[path] = { ...entry, sha256: next, sizeBytes: bytes.length };
    changed.push(path);
  }
  if (changed.length)
    await writeAtomic(
      join(root, "00-manifest/hashes.json"),
      `${JSON.stringify(inventory, null, 2)}\n`,
    );
  return changed;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  const index = process.argv.indexOf("--id");
  if (index < 0 || !process.argv[index + 1])
    throw new Error("Use --id <registered-scenario>");
  const changed = await refreshScenarioHashes(
    resolve("test/fixtures/ai-intake-corpus"),
    process.argv[index + 1],
  );
  process.stdout.write(`${changed.length} source hashes refreshed\n`);
  for (const path of changed) process.stdout.write(`${path}\n`);
}
