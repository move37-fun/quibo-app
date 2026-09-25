import { expect, it } from "vitest";
import { formatFeePence } from "./format";

it("quotes an authorised fee to the penny", () => {
  expect(formatFeePence(4_951)).toBe("£49.51");
  expect(formatFeePence(9_900)).toBe("£99");
});
