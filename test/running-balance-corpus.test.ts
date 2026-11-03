import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { compareCorpusActual } from "@/lib/ai-corpus/compare";
import { loadCorpusScenario } from "@/lib/ai-corpus/load";

const root = join(process.cwd(), "test/fixtures/ai-intake-corpus");

it.each(["05-page-gap", "06-unknown-monetary-region"])(
  "%s accepts rejection at either validation stage but never categorization",
  (name) => {
    const scenario = loadCorpusScenario(
      root,
      `12-running-balance-statements/${name}`,
    );
    const expected = JSON.parse(
      readFileSync(join(root, scenario.id, "expected.json"), "utf8"),
    );
    const sha256 = scenario.inputs.find((input) =>
      input.path.endsWith(".pdf"),
    )?.sha256;
    for (const code of [
      expected.expected_source_result.reason,
      "declared_unreadable",
    ]) {
      const actual = {
        runStatus: "failed",
        proposalCount: 0,
        documents: [
          {
            sha256,
            outcome: "failed",
            code,
            ...(code === "declared_unreadable"
              ? {}
              : { sourceVerification: expected.expected_source_result }),
          },
        ],
      };
      expect(compareCorpusActual(scenario, actual)).toEqual({
        status: "passed",
        diffs: [],
      });
      expect(
        compareCorpusActual(scenario, { ...actual, proposalCount: 1 }).status,
      ).toBe("failed");
      expect(
        compareCorpusActual(scenario, { ...actual, runStatus: "completed" })
          .status,
      ).toBe("failed");
      expect(
        compareCorpusActual(scenario, {
          ...actual,
          documents: [
            { ...actual.documents[0], outcome: "running_balances_verified" },
          ],
        }).status,
      ).toBe("failed");
      expect(
        compareCorpusActual(scenario, {
          ...actual,
          documents: [{ ...actual.documents[0], code: "api_error" }],
        }).status,
      ).toBe("failed");
    }
  },
);
