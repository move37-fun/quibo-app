import { expect, it } from "vitest";
import { parseListSort } from "./list-sort";

it("accepts only known columns and explicit directions", () => {
  expect(parseListSort("name:desc", ["name", "created_at"])).toEqual({
    column: "name",
    direction: "desc",
  });
  for (const value of [
    null,
    "name",
    "name:sideways",
    "private_column:asc",
    "name:asc:extra",
  ])
    expect(parseListSort(value, ["name", "created_at"])).toBeNull();
});
