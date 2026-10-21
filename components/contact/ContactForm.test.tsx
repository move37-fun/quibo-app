// @vitest-environment jsdom

/**
 * The trade picker used to print the RAW option value on its closed trigger — Base UI
 * resolves `<Select.Value>` against `Select.Root`'s `items` prop and falls back to the
 * value without it — so picking "Bricklayer" read "brickie" and "Other"
 * read "other". `config/trades.ts` keeps trade ids and display names deliberately
 * different, so the two can never be assumed interchangeable here.
 *
 * Unlike the admin card's pickers, this one has no seedable value (the field starts
 * empty and shows a placeholder), so the selection has to be made for real. The popup
 * is opened by keyboard rather than a click: Base UI's pointer path measures the
 * trigger through Floating UI, which jsdom cannot satisfy.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { ContactForm } from "@/components/contact/ContactForm";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function chooseTrade(label: string) {
  render(<ContactForm />);
  return selectTrade(label);
}

async function selectTrade(label: string) {
  const trigger = screen.getByRole("combobox", { name: /your trade/i });
  fireEvent.pointerDown(trigger);
  fireEvent.pointerUp(trigger);
  fireEvent.click(trigger);
  const option = await screen.findByRole("option", { name: label });
  fireEvent.pointerDown(option);
  fireEvent.pointerUp(option);
  fireEvent.click(option);
  return trigger;
}

describe("ContactForm trade picker", () => {
  it("shows a chosen trade's name, not its config id", async () => {
    const trigger = await chooseTrade("Bricklayer");
    expect(trigger.textContent).toContain("Bricklayer");
    expect(trigger.textContent).not.toContain("brickie");
  });

  it("shows the full wording of the catch-all option", async () => {
    const trigger = await chooseTrade("Other");
    expect(trigger.textContent).toContain("Other");
    expect(screen.getByLabelText("Tell us your trade")).toBeTruthy();
  });

  it("offers the placeholder until a trade is picked", () => {
    render(<ContactForm />);
    expect(
      screen.getByRole("combobox", { name: /your trade/i }).textContent,
    ).toContain("Select your trade");
  });
});

it.each([false, true])(
  "sends Other text only while Other remains selected (switch: %s)",
  async (switchTrade) => {
    const send = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", send);
    await chooseTrade("Other");
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Synthetic Customer" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "synthetic@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Please help." },
    });
    fireEvent.change(screen.getByLabelText("Tell us your trade"), {
      target: { value: "  Stone mason  " },
    });
    if (switchTrade) await selectTrade("Carpenter");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await screen.findByText("Thanks. Message received");
    const body = JSON.parse(send.mock.calls[0][1].body);
    expect(body.tradeSelection).toBe(switchTrade ? "carpenter" : "other");
    expect(body.selfDescribedTrade).toBe(
      switchTrade ? undefined : "Stone mason",
    );
  },
);

it("sends the inline message and selected PDFs together, preserving them after a failed attempt", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce({
      ok: false,
      json: async () => ({ ok: false, error: "Please try again." }),
    })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ok: true, id: "enquiry" }),
    });
  vi.stubGlobal("fetch", send);
  render(
    <ContactForm
      framed={false}
      entryPoint="return-additional-pages"
      documentOwnership={{ kind: "token", token: "private-fixture" }}
    />,
  );
  fireEvent.change(screen.getByLabelText("Your name"), {
    target: { value: "Synthetic Customer" },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "synthetic@example.com" },
  });
  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: "I also had a PAYE job." },
  });
  fireEvent.change(screen.getByLabelText("Supporting documents"), {
    target: {
      files: [new File(["%PDF-1.4"], "p60.pdf", { type: "application/pdf" })],
    },
  });
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(
    screen.getByRole("button", { name: "Send message and documents" }),
  );
  await screen.findByText("Please try again.");
  const [, init] = send.mock.calls[0];
  expect(init.headers).toBeUndefined();
  expect(init.body).toBeInstanceOf(FormData);
  expect(init.body.get("ownership")).toBe(
    JSON.stringify({ kind: "token", token: "private-fixture" }),
  );
  expect(init.body.get("message")).toBe("I also had a PAYE job.");
  expect(init.body.getAll("files").map((file: File) => file.name)).toEqual([
    "p60.pdf",
  ]);
  expect(screen.getByText("p60.pdf")).toBeTruthy();
  expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe(
    "I also had a PAYE job.",
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Send message and documents" }),
  );
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toContain(
      "Your message and documents have been received",
    ),
  );
});
