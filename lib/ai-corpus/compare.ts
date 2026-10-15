import { isDeepStrictEqual } from "node:util";
import type {
  CorpusAssertion,
  CorpusDiff,
  CorpusResult,
  CorpusScenario,
} from "./types";

function child(
  root: unknown,
  token: string,
): { found: boolean; value: unknown } {
  if (Array.isArray(root)) {
    const index = Number(token);
    return Number.isSafeInteger(index) && index >= 0 && index < root.length
      ? { found: true, value: root[index] }
      : { found: false, value: null };
  }
  if (root !== null && typeof root === "object" && Object.hasOwn(root, token))
    return { found: true, value: (root as Record<string, unknown>)[token] };
  return { found: false, value: null };
}

function atPointer(
  root: unknown,
  pointer: string,
): { found: boolean; value: unknown } {
  let current: { found: boolean; value: unknown } = {
    found: true,
    value: root,
  };
  for (const encoded of pointer.slice(1).split("/")) {
    if (!current.found) return current;
    current = child(
      current.value,
      encoded.replace(/~1/g, "/").replace(/~0/g, "~"),
    );
  }
  return current;
}

function emit(
  diffs: CorpusDiff[],
  assertion: CorpusAssertion,
  path: string,
  expected: unknown,
  actual: unknown,
  kind: CorpusDiff["kind"],
): void {
  diffs.push({
    path,
    expected,
    actual,
    kind,
    ...(assertion.sourcePath ? { sourcePath: assertion.sourcePath } : {}),
  });
}

function diffEqual(
  assertion: CorpusAssertion,
  path: string,
  expected: unknown,
  actual: unknown,
  diffs: CorpusDiff[],
): void {
  if (isDeepStrictEqual(expected, actual)) return;
  if (
    expected !== null &&
    actual !== null &&
    typeof expected === "object" &&
    typeof actual === "object"
  ) {
    if (Array.isArray(expected) && Array.isArray(actual)) {
      for (
        let index = 0;
        index < Math.max(expected.length, actual.length);
        index++
      ) {
        const nested = `${path}/${index}`;
        if (index >= actual.length)
          emit(diffs, assertion, nested, expected[index], null, "missing");
        else if (index >= expected.length)
          emit(diffs, assertion, nested, null, actual[index], "extra");
        else
          diffEqual(assertion, nested, expected[index], actual[index], diffs);
      }
      return;
    }
    if (!Array.isArray(expected) && !Array.isArray(actual)) {
      const before = expected as Record<string, unknown>;
      const after = actual as Record<string, unknown>;
      for (const key of Object.keys(before)) {
        const nested = `${path}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`;
        if (!Object.hasOwn(after, key))
          emit(diffs, assertion, nested, before[key], null, "missing");
        else diffEqual(assertion, nested, before[key], after[key], diffs);
      }
      for (const key of Object.keys(after)
        .filter((key) => !Object.hasOwn(before, key))
        .sort())
        emit(
          diffs,
          assertion,
          `${path}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`,
          null,
          after[key],
          "extra",
        );
      return;
    }
  }
  emit(diffs, assertion, path, expected, actual, "changed");
}

export function compareCorpusActual(
  scenario: CorpusScenario,
  actual: unknown,
): { status: CorpusResult["status"]; diffs: CorpusDiff[] } {
  if (!scenario.assertions.length) return { status: "unreviewed", diffs: [] };
  const diffs: CorpusDiff[] = [];
  for (const assertion of scenario.assertions) {
    const found = atPointer(actual, assertion.path);
    if (assertion.operator === "absent") {
      if (found.found)
        emit(diffs, assertion, assertion.path, null, found.value, "extra");
      continue;
    }
    if (!found.found) {
      emit(
        diffs,
        assertion,
        assertion.path,
        assertion.expected,
        null,
        "missing",
      );
      continue;
    }
    if (assertion.operator === "eq") {
      diffEqual(
        assertion,
        assertion.path,
        assertion.expected,
        found.value,
        diffs,
      );
    } else if (assertion.operator === "one_of") {
      if (
        !(assertion.expected as unknown[]).some((item) =>
          isDeepStrictEqual(item, found.value),
        )
      )
        emit(
          diffs,
          assertion,
          assertion.path,
          assertion.expected,
          found.value,
          "changed",
        );
    } else if (assertion.operator === "contains") {
      const contains = Array.isArray(found.value)
        ? found.value.some((item) =>
            isDeepStrictEqual(item, assertion.expected),
          )
        : typeof found.value === "string" &&
            typeof assertion.expected === "string"
          ? found.value.includes(assertion.expected)
          : false;
      if (!contains)
        emit(
          diffs,
          assertion,
          assertion.path,
          assertion.expected,
          found.value,
          "missing",
        );
    }
  }
  return {
    status: diffs.length
      ? "failed"
      : scenario.knownDefect
        ? "known_defect"
        : "passed",
    diffs,
  };
}
