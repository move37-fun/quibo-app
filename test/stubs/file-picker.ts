import { fireEvent, screen } from "@testing-library/react";

/**
 * Driving a file input under jsdom, shared by the two upload-form tests.
 *
 * Both forms now use the same selection hook and the same "Ready to send" list
 * (`lib/uploads/use-selected-files.ts`, `components/upload/SelectedFiles.tsx`), so
 * their tests were about to hold three identical helpers. Extracted rather than
 * copied for the same reason the components were: a dedupe key defined twice is a
 * dedupe key that can disagree with itself.
 */

/**
 * A PDF with a CONTROLLABLE identity.
 *
 * jsdom computes `size` from the blob parts and defaults `lastModified` to `now()`,
 * and both are part of the dedupe key — so a test that cannot set them cannot tell
 * "the same file picked twice" from "two files that happen to share a name".
 */
export function pdf(name: string, size = 1024, lastModified = 1): File {
  const file = new File(["x"], name, { type: "application/pdf" });
  Object.defineProperty(file, "size", { value: size });
  Object.defineProperty(file, "lastModified", { value: lastModified });
  return file;
}

/**
 * Pick `files` on `input`.
 *
 * `input.files` is read-only in jsdom and fireEvent's `target` assignment cannot set
 * it, so it is defined directly.
 */
export function pick(input: HTMLInputElement, files: File[]) {
  Object.defineProperty(input, "files", {
    value: files,
    writable: true,
    configurable: true,
  });
  fireEvent.change(input);
}

/** The one file input a form renders. */
export function fileInputIn(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error("no file input rendered");
  return input as HTMLInputElement;
}

/**
 * The attached files, in order, read off the "Ready to send" list.
 *
 * Filtered on the aria-label ATTRIBUTE, not the accessible name: "Remove all" has no
 * aria-label and would otherwise come through as an empty entry.
 */
export const listedNames = (): string[] =>
  screen
    .queryAllByRole("button")
    .map((button) => button.getAttribute("aria-label") ?? "")
    .filter((label) => label.startsWith("Remove "))
    .map((label) => label.replace(/^Remove /, ""));
