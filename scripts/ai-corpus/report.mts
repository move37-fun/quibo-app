import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import type { CorpusResult } from "../../lib/ai-corpus/types.js";

export async function writeAtomic(
  path: string,
  content: string,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, content, { mode: 0o600 });
  await rename(temporary, path);
}

export async function writeCorpusArtifacts(
  root: string,
  result: CorpusResult,
  modelResponses: { stage: string; rawResponse: string }[] = [],
): Promise<string[]> {
  const directory = resolve(root, result.scenarioId);
  if (!directory.startsWith(`${resolve(root)}${sep}`))
    throw new Error("Unsafe scenario artifact path");
  const files = [
    ["actual.json", `${JSON.stringify(result.actual, null, 2)}\n`],
    ["diff.json", `${JSON.stringify(result.diffs, null, 2)}\n`],
    [
      "summary.md",
      `# ${result.scenarioId}\n\nStatus: ${result.status}\n\nDifferences: ${result.diffs.length}\n\nModel calls: ${result.modelCalls}\n`,
    ],
  ] as const;
  const paths: string[] = [];
  for (const [name, content] of files) {
    const path = resolve(directory, name);
    await writeAtomic(path, content);
    paths.push(path);
  }
  for (const [index, response] of modelResponses.entries()) {
    if (Buffer.byteLength(response.rawResponse, "utf8") > 1024 * 1024)
      throw new Error("Raw model artifact exceeds 1 MiB");
    const stage = response.stage.replace(/[^a-z0-9_-]/gi, "_");
    const path = resolve(directory, `raw-response-${index + 1}-${stage}.txt`);
    await writeAtomic(path, response.rawResponse);
    paths.push(path);
  }
  return paths;
}
