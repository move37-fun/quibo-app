import { resolve } from "node:path";
import { listCorpusScenarios } from "../../lib/ai-corpus/load.js";
import {
  createLocalAdapters,
  runLocalScenario,
} from "../../lib/ai-corpus/local-executors.js";

const root = resolve("test/fixtures/ai-intake-corpus");
const adapters = createLocalAdapters(root);
const scenarios = listCorpusScenarios(root).filter(
  (scenario) =>
    ["upload_rejection", "mock_transport", "legacy_image"].includes(
      scenario.executor,
    ) || scenario.runModel === false,
);
const results = [];
for (const scenario of scenarios) {
  const result = await runLocalScenario(scenario, adapters);
  results.push(result);
  process.stdout.write(
    `${result.status}\t${result.scenarioId}\t${result.diffs.length} diffs\n`,
  );
}
process.stdout.write(
  `${results.length} local scenarios; ${results.filter((result) => result.status === "passed").length} passed; ${results.filter((result) => result.status === "blocked").length} requires a live model\n`,
);
if (
  results.some(
    (result) => result.status === "failed" || result.status === "unreviewed",
  )
)
  process.exitCode = 1;
