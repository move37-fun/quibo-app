import { expect, it } from "vitest";
import { CAPTURE_TRADE_OPTIONS, tradeLabel } from "./capture-trades";

it("sorts named trades alphabetically and keeps Other last", () => {
  expect(CAPTURE_TRADE_OPTIONS.at(-1)).toEqual({
    value: "other",
    label: "Other",
  });
  const labels = CAPTURE_TRADE_OPTIONS.slice(0, -1).map(({ label }) => label);
  expect(labels).toEqual(
    [...labels].sort((a, b) => a.localeCompare(b, "en-GB")),
  );
  expect(new Set(CAPTURE_TRADE_OPTIONS.map(({ value }) => value)).size).toBe(
    CAPTURE_TRADE_OPTIONS.length,
  );
});

it("uses the same labels for stored ids while preserving custom trade descriptions", () => {
  expect(tradeLabel("brickie")).toBe("Bricklayer");
  expect(tradeLabel("plant-operator")).toBe("Plant operator");
  expect(tradeLabel("other")).toBe("Other");
  expect(tradeLabel("Stone mason")).toBe("Stone mason");
});
