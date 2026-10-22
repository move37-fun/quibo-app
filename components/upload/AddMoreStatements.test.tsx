// @vitest-environment jsdom

/**
 * The per-family "add more" popover on the AI review step.
 *
 * Two things here are worth the jsdom cost, and both are silent when wrong.
 *
 * The FIELD NAME is the first: the zone a file lands in IS its source type, and a
 * credit-card statement stored as a bank statement reconciles perfectly while
 * recording every material purchase as INCOME. Both families are asserted, and
 * each asserts the OTHER field is empty, because a component that posted
 * everything as `cardFiles` would pass a card-only test.
 *
 * The CONSENT GATE is the second: this is the disclosure the whole upload path
 * relies on, and a Send that works without it would look identical on screen.
 * Asserted in both directions, since "disabled" alone passes against a button
 * that is never enabled at all.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { pdf, pick } from "../../test/stubs/file-picker";
import { AddMoreStatements } from "./AddMoreStatements";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A resolved fetch stub for a successful (201) submission. */
function stubSuccessfulSubmit() {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ ok: true, id: "batch-2" }), {
      status: 201,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const sendButton = () => screen.getByRole("button", { name: /^send/i });

/** Open the popover. Its content is portalled, so it is queried off the document. */
async function openPopover() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /add more/i }));
  });
}

/**
 * Attach one file to the popover's drop zone.
 *
 * Queried off `document.body`, not the render container: Base UI portals the
 * popup, so the drop zone is not inside the tree the component rendered into.
 */
function attachOneFile(name = "may.pdf") {
  const input = document.body.querySelector('input[type="file"]');
  if (!input) throw new Error("no file input rendered");
  pick(input as HTMLInputElement, [pdf(name)]);
}

function tickConsent() {
  fireEvent.click(screen.getByRole("checkbox", { name: /i agree to quibo/i }));
}

describe("AddMoreStatements", () => {
  it("posts a bank file as `files`, and nothing as `cardFiles`", async () => {
    const fetchMock = stubSuccessfulSubmit();
    const onSent = vi.fn();
    render(
      <AddMoreStatements token="tok-1" family="bank" onSent={onSent} />, //
    );

    await openPopover();
    attachOneFile();
    tickConsent();
    await act(async () => {
      fireEvent.click(sendButton());
    });

    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.getAll("files")).toHaveLength(1);
    expect(body.getAll("cardFiles")).toHaveLength(0);
  });

  it("posts a card file as `cardFiles`, and nothing as `files`", async () => {
    const fetchMock = stubSuccessfulSubmit();
    const onSent = vi.fn();
    render(
      <AddMoreStatements token="tok-1" family="credit_card" onSent={onSent} />,
    );

    await openPopover();
    attachOneFile();
    tickConsent();
    await act(async () => {
      fireEvent.click(sendButton());
    });

    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.getAll("cardFiles")).toHaveLength(1);
    expect(body.getAll("files")).toHaveLength(0);
  });

  it("sends the token in the body and posts to the tokenised door", async () => {
    const fetchMock = stubSuccessfulSubmit();
    const onSent = vi.fn();
    render(<AddMoreStatements token="tok-1" family="bank" onSent={onSent} />);

    await openPopover();
    attachOneFile();
    tickConsent();
    await act(async () => {
      fireEvent.click(sendButton());
    });

    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/bank-statements/submit-by-token");
    const body = init.body as FormData;
    expect(body.get("token")).toBe("tok-1");
    expect(body.get("consent")).toBe("true");
    // The proof rides the body. A header would put a credential somewhere the
    // route does not read and never has.
    expect(init.headers).toBeUndefined();
  });

  it("refuses to send until consent is ticked, then allows it", async () => {
    stubSuccessfulSubmit();
    render(<AddMoreStatements token="tok-1" family="bank" onSent={vi.fn()} />);

    await openPopover();
    attachOneFile();
    // Files attached, consent not: the one state a subbie reaches by accident.
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);

    tickConsent();
    // The other half: a button that is ALWAYS disabled would pass the assertion
    // above on its own.
    expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not restart the poll, and keeps the files, when the send fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ ok: false, error: "That link is dead." }),
          {
            status: 400,
            headers: { "content-type": "application/json" },
          },
        ),
      ),
    );
    const onSent = vi.fn();
    render(<AddMoreStatements token="tok-1" family="bank" onSent={onSent} />);

    await openPopover();
    attachOneFile();
    tickConsent();
    await act(async () => {
      fireEvent.click(sendButton());
    });

    // Restarting the poll here would show the subbie a list that never gains the
    // file they think they just sent.
    expect(onSent).not.toHaveBeenCalled();
    expect(screen.getByText(/that link is dead/i)).toBeTruthy();
    // Still attached, so pressing Send again is the whole recovery.
    expect(screen.getByText(/ready to send/i)).toBeTruthy();
  });

  it("sends nothing when no file is attached", async () => {
    const fetchMock = stubSuccessfulSubmit();
    render(<AddMoreStatements token="tok-1" family="bank" onSent={vi.fn()} />);

    await openPopover();
    tickConsent();
    await act(async () => {
      fireEvent.click(sendButton());
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it.each([
  ["bank", "/api/dashboard/bank-statements/submit", "files"],
  ["credit_card", "/api/dashboard/bank-statements/submit", "cardFiles"],
  ["cis", "/api/dashboard/cis-documents/submit", "files"],
] as const)(
  "uploads %s from the shared account control through its verified endpoint",
  async (family, endpoint, field) => {
    const fetchMock = stubSuccessfulSubmit();
    const onSent = vi.fn();
    render(
      <AddMoreStatements
        ownership={{ kind: "session", leadId: "mine" }}
        family={family}
        onSent={onSent}
      />,
    );
    await openPopover();
    attachOneFile();
    tickConsent();
    await act(async () => fireEvent.click(sendButton()));
    await waitFor(() => expect(onSent).toHaveBeenCalledOnce());
    expect(fetchMock.mock.calls[0][0]).toBe(endpoint);
    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.get("leadId")).toBe("mine");
    expect(body.has("token")).toBe(false);
    expect(body.getAll(field)).toHaveLength(1);
    if (family === "credit_card") expect(body.getAll("files")).toHaveLength(0);
    else expect(body.getAll("cardFiles")).toHaveLength(0);
  },
);
