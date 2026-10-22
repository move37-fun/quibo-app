import { expect, it } from "vitest";
import {
  captureTradeName,
  captureTradeSchema,
  optionalTradeSchema,
} from "./capture-trade";

it.each(["", "bogus"])(
  "rejects an invalid trade selection %s",
  (tradeSelection) => {
    expect(captureTradeSchema.safeParse({ tradeSelection }).success).toBe(
      false,
    );
  },
);
it.each([undefined, "", "   ", "x".repeat(81)])(
  "requires a usable Other description %s",
  (selfDescribedTrade) => {
    expect(
      captureTradeSchema.safeParse({
        tradeSelection: "other",
        selfDescribedTrade,
      }).success,
    ).toBe(false);
  },
);
it("stores the listed label instead of stale Other text", () => {
  const trade = captureTradeSchema.parse({
    tradeSelection: "brickie",
    selfDescribedTrade: "Old text",
  });
  expect(captureTradeName(trade)).toBe("Bricklayer");
});
it("trims the required Other trade", () => {
  const trade = captureTradeSchema.parse({
    tradeSelection: "other",
    selfDescribedTrade: "  Stone mason  ",
  });
  expect(captureTradeName(trade)).toBe("Stone mason");
});

it("allows an unanswered optional trade but validates any supplied selection", () => {
  expect(optionalTradeSchema.safeParse({ tradeSelection: "" }).success).toBe(
    true,
  );
  expect(
    optionalTradeSchema.safeParse({ tradeSelection: "bogus" }).success,
  ).toBe(false);
  expect(
    optionalTradeSchema.safeParse({
      tradeSelection: "other",
      selfDescribedTrade: " ",
    }).success,
  ).toBe(false);
  expect(
    optionalTradeSchema.parse({
      tradeSelection: "other",
      selfDescribedTrade: "  Stone mason  ",
    }).selfDescribedTrade,
  ).toBe("Stone mason");
});
