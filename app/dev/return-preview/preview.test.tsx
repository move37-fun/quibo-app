// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../../test/dom-stubs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { ReturnPreviewFixture } from "./preview";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("simulates payment locally and waits for the additional-pages answer before download", async () => {
  const transport = vi.fn(
    async () => new Response(new Blob(["%PDF"], { type: "application/pdf" })),
  );
  vi.stubGlobal("fetch", transport);
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = () => "blob:paid";
      static revokeObjectURL = vi.fn();
    },
  );
  render(<ReturnPreviewFixture />);
  expect(screen.getByText(/no real payment/i)).toBeTruthy();
  expect(transport).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("button", { name: "Pay £99 and download my PDF" }),
  ).toBeNull();
  for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
  fireEvent.click(
    screen.getByRole("button", { name: "Confirm and continue to payment" }),
  );
  await screen.findByRole("button", { name: "Pay £99 and download my PDF" });
  expect(transport).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Pay £99 and download my PDF" }),
  );
  const download = await screen.findByRole("button", {
    name: "Download my PDF",
  });
  expect((download as HTMLButtonElement).disabled).toBe(true);
  expect(transport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("radio", { name: "No" }));
  fireEvent.click(download);
  await waitFor(() =>
    expect(transport).toHaveBeenCalledWith("/dev/return-preview/pdf"),
  );
  expect(screen.queryByRole("textbox", { name: "Full name" })).toBeNull();
  expect(
    screen
      .getByRole("button", { name: "How your figures were calculated" })
      .getAttribute("aria-expanded"),
  ).toBe("false");
});

it("shows a revision draft with fresh consent and rejects every billing transport", async () => {
  const transport = vi.fn(
    async () => new Response("unexpected", { status: 500 }),
  );
  vi.stubGlobal("fetch", transport);
  render(<ReturnPreviewFixture revisionMode="draft" />);
  expect(screen.getByText("No additional payment required")).toBeTruthy();
  expect(screen.getAllByRole("checkbox")).toHaveLength(4);
  expect(
    screen
      .getAllByRole("checkbox")
      .every((box) => box.getAttribute("aria-checked") === "false"),
  ).toBe(true);
  expect((await fetch("/api/dashboard/authorize")).status).toBe(403);
  expect((await fetch("/api/billing/setup-intent")).status).toBe(403);
  expect(transport).not.toHaveBeenCalled();
});

it("preview_profile_choice_selects_only_the_development_pdf_transport", async () => {
  const transport = vi.fn(
    async () =>
      new Response("%PDF", { headers: { "content-type": "application/pdf" } }),
  );
  vi.stubGlobal("fetch", transport);
  render(<ReturnPreviewFixture />);
  fireEvent.change(screen.getByLabelText("PDF renderer"), {
    target: { value: "gotenberg-v1" },
  });
  await fetch("/api/prepared-return?format=pdf");
  expect(transport).toHaveBeenCalledWith(
    "/dev/return-preview/pdf?profile=gotenberg-v1",
  );
  expect((await fetch("/api/billing/setup-intent")).status).toBe(403);
});
