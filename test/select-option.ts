import { fireEvent, screen } from "@testing-library/react";

/** Drive Base UI's visible picker rather than changing its button like an input. */
export function openSelect(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger);
  fireEvent.pointerUp(trigger);
  fireEvent.click(trigger);
}

export function chooseSelectOption(trigger: HTMLElement, label: string) {
  openSelect(trigger);
  const option = screen.getByRole("option", { name: label });
  fireEvent.pointerDown(option);
  fireEvent.pointerUp(option);
  fireEvent.click(option);
}
