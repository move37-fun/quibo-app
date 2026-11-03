// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BankPromptRecovery } from "./BankPromptRecovery";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const review = {
  kind: "eligible",
  generation: 0,
  manifest: [{ id: "doc", sha256: "a".repeat(64) }],
  oldPrompt: { id: "old", version: 3, sha256: "b".repeat(64) },
  newPrompt: { id: "new", version: 5, sha256: "c".repeat(64) },
};
it("requires review and a reason, then sends the exact snapshot only once", async () => {
  let complete: (value: Response) => void = () => {};
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(review))
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          complete = resolve;
        }),
    );
  vi.stubGlobal("fetch", fetcher);
  render(<BankPromptRecovery batchId="batch" leadHref="/admin/leads/lead" />);
  fireEvent.click(
    screen.getByRole("button", { name: "Review prompt recovery" }),
  );
  await screen.findByText(/Bank prompt v3/);
  const confirm = screen.getByRole("button", {
    name: "Use published bank prompt",
  }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Reason for recovery"), {
    target: { value: "Reviewed terminal failed attempts" },
  });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
    oldPromptId: "old",
    newPromptId: "new",
    manifest: review.manifest,
    reason: "Reviewed terminal failed attempts",
  });
  complete(Response.json({ kind: "recovered" }));
  await screen.findByText(/Bank prompt updated/);
  expect(refresh).toHaveBeenCalled();
});
it("discards a stale confirmation and asks for another review", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(review))
      .mockResolvedValueOnce(
        Response.json(
          { kind: "refused", reason: "review_changed" },
          { status: 409 },
        ),
      ),
  );
  render(<BankPromptRecovery batchId="batch" leadHref={null} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Review prompt recovery" }),
  );
  await screen.findByLabelText("Reason for recovery");
  fireEvent.change(screen.getByLabelText("Reason for recovery"), {
    target: { value: "Reviewed terminal failed attempts" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Use published bank prompt" }),
  );
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Use published bank prompt" }),
    ).toBeNull(),
  );
  expect(screen.getByRole("alert").textContent).toContain(
    "Review the batch again",
  );
});
