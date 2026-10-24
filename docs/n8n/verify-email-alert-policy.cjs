const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const assert = require("node:assert/strict");
const { test } = require("node:test");
// Test the functions in the exported Code nodes, rather than maintaining a second implementation.
const workflow = JSON.parse(
  readFileSync(
    require("node:path").join(__dirname, "email-workflow-failures.json"),
    "utf8",
  ),
);
const code = (name) =>
  workflow.nodes.find((node) => node.name === name).parameters.jsCode;
const classifyCode = code("Code — Classify Failure");
const decisionCode = code("Code — Evaluate Poll Incident");
const source =
  classifyCode.slice(0, classifyCode.lastIndexOf("\nreturn ")) +
  "\n" +
  decisionCode.slice(0, decisionCode.indexOf("\nconst alert ="));

const { classify, decide } = runInNewContext(`${source}\n({classify, decide})`);
const payload = (status = 500) => ({
  workflow: { id: "VCvh0OvwyEa52rmo", name: "Staging importer" },
  trigger: {
    error: {
      message: "Service error",
      cause: { message: `${status} - {"error":{"code":${status}}}` },
    },
  },
});
test("isolated Sheets 5xx polling failures stay quiet for both importers", () => {
  for (const workflowId of ["VCvh0OvwyEa52rmo", "DpzvwzhHUErpmMPR"]) {
    for (const status of [500, 502, 503, 504]) {
      const input = payload(status);
      input.workflow.id = workflowId;
      const alert = classify(input);
      assert.equal(alert.transient, true);
      assert.equal(decide(alert, {}, 1000000).sendAlert, false);
    }
  }
});
test("credentials, other statuses, unknown errors, and processing errors alert immediately", () => {
  for (const status of [400, 401, 403, 404, 429])
    assert.equal(classify(payload(status)).transient, false);
  const processing = payload();
  processing.execution = {
    error: { message: "needs manual" },
    lastNodeExecuted: "HTTP Create Lead",
  };
  assert.equal(classify(processing).transient, false);
  const other = payload();
  other.workflow.id = "another-workflow";
  assert.equal(classify(other).transient, false);
  assert.equal(classify({}).transient, false);
});
test("poll incidents are keyed by the failing importer", () => {
  const expression =
    "={{ $('Code — Classify Failure').first().json.workflowId }}";
  for (const name of [
    "Data Table — Read Poll Incident",
    "Data Table — Record Poll Failure",
    "Data Table — Mark Incident Notified",
  ]) {
    const node = workflow.nodes.find((item) => item.name === name);
    assert.equal(node.parameters.filters.conditions[0].keyValue, expression);
    if (node.parameters.columns)
      assert.equal(node.parameters.columns.value.workflow_id, expression);
  }
});
test("eleven one-minute failures alert at ten minutes, only once after delivery", () => {
  const alert = classify(payload());
  let state = {};
  for (let minute = 0; minute <= 10; minute++) {
    const result = decide(alert, state, 1000000 + minute * 60000);
    assert.equal(result.sendAlert, minute === 10);
    state = result.state;
  }
  state.notified = true;
  assert.equal(decide(alert, state, 1660000).sendAlert, false);
});
test("a gap resets the incident rather than joining isolated failures", () => {
  const alert = classify(payload());
  const state = decide(alert, {}, 1000000).state;
  const result = decide(alert, state, 1000000 + 4 * 3600000);
  assert.equal(result.sendAlert, false);
  assert.equal(result.state.count, 1);
  assert.equal(result.state.firstAt, 15400000);
});
test("recovery gap rearms alerts and failed delivery remains retryable", () => {
  const alert = classify(payload());
  const state = {
    firstAt: 1000000,
    lastAt: 1540000,
    count: 10,
    notified: false,
  };
  const ready = decide(alert, state, 1600000);
  assert.equal(ready.sendAlert, true);
  assert.equal(ready.state.notified, false);
  assert.equal(decide(alert, ready.state, 1660000).sendAlert, true);
  const restarted = decide(alert, { ...ready.state, notified: true }, 1900000);
  assert.equal(restarted.state.notified, false);
  assert.equal(restarted.sendAlert, false);
});
test("alert detail preserves status without copying unrelated payload", () => {
  const input = payload();
  input.customer = { email: "must-not-copy@example.test" };
  const alert = classify(input);
  assert.equal(alert.httpStatus, 500);
  assert.equal(JSON.stringify(alert).includes("must-not-copy"), false);
});

test("unrelated trigger failures retain a generic node label", () => {
  const input = payload();
  input.workflow.id = "another-workflow";
  assert.equal(classify(input).nodeName, "Trigger / activation");
});
test("unavailable or corrupt stored state alerts immediately", () => {
  for (const row of [
    { error: "Synthetic unavailable" },
    { state_json: "bad JSON" },
    { state_json: "null" },
    { state_json: "[]" },
  ]) {
    const result = runInNewContext(`(function () {${decisionCode}})()`, {
      $input: { first: () => ({ json: row }) },
      $: () => ({ first: () => ({ json: classify(payload()) }) }),
      Date: { now: () => 1000000 },
    });
    assert.equal(result[0].json.sendAlert, true);
  }
});
