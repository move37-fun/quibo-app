import { expect, it } from "vitest";
import { formatCell, plainCellText } from "./format-cell";

it("uses shared trade labels for displayed cells and their searchable text", () => {
  for (const format of [formatCell, plainCellText]) {
    expect(format("trade", "brickie")).toBe("Bricklayer");
    expect(format("trade", "Stone mason")).toBe("Stone mason");
  }
});
