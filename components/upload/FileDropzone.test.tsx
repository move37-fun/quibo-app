// @vitest-environment jsdom

import {
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pdf } from "../../test/stubs/file-picker";
import { FileDropzone } from "./FileDropzone";

afterEach(cleanup);

const onFiles = vi.fn();

/**
 * A dragleave carrying `relatedTarget`, which fireEvent alone cannot deliver.
 *
 * jsdom implements no `DragEvent`, so Testing Library falls back to plain `Event` —
 * whose init ignores `relatedTarget`, leaving it undefined in the handler and making
 * every leave look like a leave of the whole box. Set directly, exactly as the shared
 * `pick()` helper sets the read-only `input.files`.
 */
function dragLeaveTowards(box: Element, next: Element): Event {
  const event = createEvent.dragLeave(box);
  Object.defineProperty(event, "relatedTarget", { value: next });
  return event;
}

/** The box and its input. The box carries the drag handlers; the input carries focus. */
function renderZone(props: { disabled?: boolean } = {}) {
  onFiles.mockReset();
  const { container } = render(
    <FileDropzone
      multiple
      accept="application/pdf"
      prompt="Add your CIS statements"
      onFiles={onFiles}
      id="zone-input"
      {...props}
    />,
  );
  const box = container.querySelector("label");
  const input = container.querySelector('input[type="file"]');
  if (!box || !input)
    throw new Error("dropzone did not render a label + input");
  return { box, input: input as HTMLInputElement };
}

describe("FileDropzone", () => {
  it("hands a dropped file to the caller unchanged", () => {
    // Unchanged is the point: every rule about what may be attached lives in
    // useSelectedFiles/validateStatementFiles, so a dropped file and a picked file
    // must arrive by the same door and be judged identically.
    const { box } = renderZone();
    const file = pdf("cis-april.pdf");

    fireEvent.drop(box, { dataTransfer: { files: [file] } });

    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0][0]).toEqual([file]);
  });

  it("refuses a drop when disabled", () => {
    // The caller disables at its file cap. Accepting a drop here would make
    // drag-and-drop a way round the one limit the box exists to show.
    const { box } = renderZone({ disabled: true });

    fireEvent.drop(box, { dataTransfer: { files: [pdf("extra.pdf")] } });

    expect(onFiles).not.toHaveBeenCalled();
  });

  it("highlights while a drag is over it and drops the highlight on leaving", () => {
    const { box } = renderZone();

    fireEvent.dragOver(box);
    expect(box.getAttribute("data-dragging")).toBe("true");

    fireEvent.dragLeave(box, { relatedTarget: null });
    expect(box.getAttribute("data-dragging")).toBe(null);
  });

  it("keeps the highlight when the pointer crosses onto its own content", () => {
    // dragleave also fires for a child, which would flicker the highlight off
    // mid-drag over the icon or the prompt.
    const { box } = renderZone();
    const child = box.querySelector("span");
    if (!child) throw new Error("no child to cross onto");

    fireEvent.dragOver(box);
    fireEvent(box, dragLeaveTowards(box, child));

    expect(box.getAttribute("data-dragging")).toBe("true");
  });

  it("does not highlight a drag while disabled", () => {
    const { box } = renderZone({ disabled: true });

    fireEvent.dragOver(box);

    expect(box.getAttribute("data-dragging")).toBe(null);
  });

  it("still takes a picked file, and clears the input so the same one can be re-picked", () => {
    const { input } = renderZone();
    Object.defineProperty(input, "files", {
      value: [pdf("cis-may.pdf")],
      writable: true,
      configurable: true,
    });

    fireEvent.change(input);

    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("");
  });

  it("puts unknown props on the INPUT, not the box", () => {
    // FormControl clones this component with id/aria-describedby/aria-invalid, and
    // the id has to land on the input or the caller's <FormLabel htmlFor> — and
    // every getByLabelText in the upload tests — stops resolving to a control.
    const { box, input } = renderZone();

    expect(input.id).toBe("zone-input");
    expect(box.id).toBe("");
  });

  it("hides its own prompt from assistive tech", () => {
    // The prompt duplicates the caller's FormLabel. Left exposed it would join that
    // label in the input's accessible name and announce as one run-on.
    renderZone();

    expect(
      screen.queryByText(/add your cis statements/i)?.closest("[aria-hidden]"),
    ).toBeTruthy();
  });

  it("passes accept through to the picker, which is all accept ever did", () => {
    // `accept` filters the picker dialog only — it has never applied to a drop in
    // any browser, which is why the MIME check lives in the shared validator.
    const { input } = renderZone();

    expect(input.accept).toBe("application/pdf");
  });
});

it("opens a single-file picker through its compact replacement button", async () => {
  const onFiles = vi.fn();
  render(
    <FileDropzone
      variant="button"
      prompt="Upload march.pdf again"
      aria-label="Replacement for march.pdf"
      accept="application/pdf"
      onFiles={onFiles}
    />,
  );
  const input = screen.getByLabelText(
    "Replacement for march.pdf",
  ) as HTMLInputElement;
  const click = vi.spyOn(input, "click");
  fireEvent.click(
    screen.getByRole("button", { name: "Upload march.pdf again" }),
  );
  expect(click).toHaveBeenCalledOnce();
});
