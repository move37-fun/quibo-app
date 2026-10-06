// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { DatePicker } from "./date-picker";

afterEach(cleanup);

it("shows a UK date and forwards form accessibility props to its button", () => {
  const onBlur = vi.fn();
  render(
    <DatePicker
      value="2025-04-06"
      onChange={() => {}}
      onBlur={onBlur}
      name="startDate"
      aria-label="Date your business started"
      aria-describedby="start-date-help"
      aria-invalid={true}
    />,
  );
  const trigger = screen.getByRole("button", {
    name: "Date your business started",
  });
  expect(trigger.textContent).toContain("6 Apr 2025");
  expect(trigger.getAttribute("name")).toBe("startDate");
  expect(trigger.getAttribute("aria-describedby")).toBe("start-date-help");
  expect(trigger.getAttribute("aria-invalid")).toBe("true");
});

it("keeps tax-year bounds inclusive in the calendar", () => {
  const onChange = vi.fn();
  render(
    <DatePicker
      value="2025-04-06"
      onChange={onChange}
      min="2025-04-06"
      max="2026-04-05"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /6 Apr 2025/ }));
  expect(
    (
      screen.getByRole("button", {
        name: "Saturday, 5 April 2025",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(
    (
      screen.getByRole("button", {
        name: /Sunday, 6 April 2025/,
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Monday, 7 April 2025" }));
  expect(onChange).toHaveBeenCalledWith("2025-04-07");
});
