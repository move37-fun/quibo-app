import { expect, it } from "vitest";
import { nextActionsFor } from "./labels";

it("describes inspection without asking admins to edit categories in the view-only review", () => {
  const actions = nextActionsFor({
    attempted: true,
    notCategorizedCount: 0,
    unplaceableCount: 1,
  });
  expect(actions.join(" ")).not.toMatch(/correct|change|edit/i);
  expect(actions.join(" ")).toMatch(/review.*categor/i);
  expect(actions.join(" ")).toMatch(/subbie.*asked/i);
});
