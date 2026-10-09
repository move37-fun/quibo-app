// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { StayAwayQuestion } from "./StayAwayQuestion";

afterEach(cleanup);

it("saves No and shows the saved choice after reload", async () => {
  const onSave = vi.fn(async () => true);
  const view = render(<StayAwayQuestion value={null} onSave={onSave} />);
  await userEvent.click(screen.getByRole("radio", { name: "No" }));
  expect(onSave).toHaveBeenCalledWith(false);
  view.rerender(<StayAwayQuestion value={false} onSave={onSave} />);
  expect(
    screen.getByRole("radio", { name: "No" }).getAttribute("aria-checked"),
  ).toBe("true");
});
