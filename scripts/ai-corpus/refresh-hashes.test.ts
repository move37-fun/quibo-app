import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { refreshScenarioHashes } from "./refresh-hashes.mjs";

it("refreshes only an explicitly named registered scenario", async () => {
  const root = await mkdtemp(join(tmpdir(), "corpus-refresh-"));
  await mkdir(join(root, "00-manifest"));
  await mkdir(join(root, "case-a"));
  await mkdir(join(root, "case-b"));
  await writeFile(
    join(root, "00-manifest/scenarios.json"),
    JSON.stringify({ scenarios: [{ id: "case-a" }, { id: "case-b" }] }),
  );
  await writeFile(
    join(root, "00-manifest/hashes.json"),
    JSON.stringify({
      corpus_version: "1",
      files: {
        "case-a/fixture.pdf": { sha256: "0".repeat(64), sizeBytes: 0 },
        "case-b/fixture.pdf": { sha256: "1".repeat(64), sizeBytes: 1 },
      },
    }),
  );
  await writeFile(join(root, "case-a/fixture.pdf"), "%PDF-test");
  const changed = await refreshScenarioHashes(root, "case-a");
  expect(changed).toEqual(["case-a/fixture.pdf"]);
  const inventory = JSON.parse(
    await readFile(join(root, "00-manifest/hashes.json"), "utf8"),
  );
  expect(inventory.files["case-a/fixture.pdf"].sizeBytes).toBe(9);
  expect(inventory.files["case-b/fixture.pdf"].sha256).toBe("1".repeat(64));
  await expect(refreshScenarioHashes(root, "unknown")).rejects.toThrow(
    "Unknown corpus scenario",
  );
});
