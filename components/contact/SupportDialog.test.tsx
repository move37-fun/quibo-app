// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { SupportDialog } from "./SupportDialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

it.each([
  [
    "step-header",
    "/upload/private-token/questions?case=secret",
    "/upload/[token]/questions",
  ],
  [
    "step-header",
    "/upload/private-token/documents",
    "/upload/[token]/documents",
  ],
  ["paid-return", "/upload/private-token/return", "/upload/[token]/return"],
  ["footer", "/about?email=secret#help", "/about"],
] as const)(
  "opens the %s support form and saves its step context",
  async (entryPoint, path, sourcePage) => {
    window.history.replaceState({}, "", path);
    const fetch = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 201 }),
    );
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    render(<SupportDialog entryPoint={entryPoint} />);
    await user.click(
      screen.getByRole("button", { name: "Need help? Contact support" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Contact support",
    });
    fireEvent.change(within(dialog).getByLabelText("Your name"), {
      target: { value: "Dave" },
    });
    fireEvent.change(within(dialog).getByLabelText("Email"), {
      target: { value: "dave@example.com" },
    });
    fireEvent.change(within(dialog).getByLabelText("Message"), {
      target: { value: "I cannot find my merchant." },
    });
    await user.click(within(dialog).getByRole("checkbox"));
    await user.click(
      within(dialog).getByRole("button", { name: "Send message" }),
    );
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({
      name: "Dave",
      email: "dave@example.com",
      consent: true,
      message: "I cannot find my merchant.",
      sourcePage,
      entryPoint,
    });
    expect(
      await within(dialog).findByText("Thanks. Message received"),
    ).toBeTruthy();
  },
);

it("closes with Escape and returns focus to its trigger", async () => {
  const user = userEvent.setup();
  render(<SupportDialog entryPoint="paid-return" label="Contact support" />);
  const trigger = screen.getByRole("button", { name: "Contact support" });
  await user.click(trigger);
  await screen.findByRole("dialog");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(trigger);
});

it.each([undefined, { kind: "token", token: "synthetic-token" } as const])(
  "uses the shared form to send PDFs and optional case proof: %j",
  async (ownership) => {
    const fetch = vi.fn(
      async (input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify(
            String(input) === "/api/contact/details"
              ? {
                  ok: true,
                  details: {
                    name: "Synthetic Customer",
                    email: "synthetic@example.com",
                    phone: "07123456789",
                    trade: "Carpenter",
                  },
                }
              : { ok: true },
          ),
          { status: 201 },
        ),
    );
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    render(<SupportDialog entryPoint="footer" ownership={ownership} />);
    await user.click(
      screen.getByRole("button", { name: "Need help? Contact support" }),
    );
    const dialog = await screen.findByRole("dialog");
    const form = within(dialog);
    if (ownership) {
      await form.findByLabelText("Message");
      expect(form.queryByLabelText("Your name")).toBeNull();
      expect(form.queryByRole("checkbox")).toBeNull();
    } else {
      fireEvent.change(form.getByLabelText("Your name"), {
        target: { value: "Synthetic Customer" },
      });
      fireEvent.change(form.getByLabelText("Email"), {
        target: { value: "synthetic@example.com" },
      });
    }
    fireEvent.change(form.getByLabelText("Message"), {
      target: { value: "Please check the attached document." },
    });
    await user.upload(
      form.getByLabelText("Supporting documents"),
      new File(["%PDF-1.4\nsynthetic"], "support.pdf", {
        type: "application/pdf",
      }),
    );
    if (!ownership) await user.click(form.getByRole("checkbox"));
    await user.click(
      form.getByRole("button", { name: "Send message and documents" }),
    );
    await form.findByText("Thanks. Message received");
    const body = fetch.mock.calls[ownership ? 1 : 0][1]?.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get("ownership")).toBe(
      ownership ? JSON.stringify(ownership) : null,
    );
    expect(body.get("entryPoint")).toBe("footer");
    expect((body.get("files") as File).name).toBe("support.pdf");
  },
);
