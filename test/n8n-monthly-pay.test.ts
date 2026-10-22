import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

// Exercise the exported n8n expression: endpoint tests alone cannot catch an
// automation that drops the monthly answer before it reaches Quibo.
const workflow = JSON.parse(
  readFileSync("docs/n8n/facebook-leads-workflow.json", "utf8"),
);
const parameters = workflow.nodes.find(
  (node: { type: string }) => node.type === "n8n-nodes-base.httpRequest",
).parameters.bodyParameters.parameters;

describe("Facebook monthly net pay mapping", () => {
  it.each([
    [{ monthly_pay_net_cis: 3000 }, "3000"],
    [{ monthly_pay_net_cis: "£3,000" }, "£3,000"],
    [{ monthly_pay_net_cis: 0 }, "0"],
    [{}, ""],
    [{ monthly_revenue: 4000 }, ""],
  ])("passes only explicitly net monthly pay from %j", ($json, expected) => {
    const mapping = parameters.find(
      (parameter: { name: string }) => parameter.name === "monthlyPay",
    );
    expect(mapping).toBeDefined();
    const expression = mapping.value.match(/^=\{\{\s*([\s\S]*?)\s*\}\}$/)?.[1];
    expect(expression).toBeTruthy();
    expect(runInNewContext(expression, { $json }, { timeout: 100 })).toBe(
      expected,
    );
  });
});
