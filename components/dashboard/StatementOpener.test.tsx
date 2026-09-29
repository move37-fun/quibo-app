// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StatementOpenerProvider, useStatementOpener } from "./StatementOpener";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function OpenFile() {
  const open = useStatementOpener();
  return (
    <button type="button" onClick={() => void open?.(2)}>
      Open file
    </button>
  );
}

it("opens a new tab during the click and then navigates to the signed source file", async () => {
  let releaseResponse: ((value: unknown) => void) | undefined;
  const fetchMock = vi.fn(
    (_url: string, _init: RequestInit) =>
      new Promise((resolve) => {
        releaseResponse = resolve;
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const tab = {
    opener: {} as unknown,
    location: { replace: vi.fn() },
    close: vi.fn(),
  };
  const openTab = vi.fn(() => tab);
  vi.stubGlobal("open", openTab);

  render(
    <StatementOpenerProvider
      ownership={{ kind: "token", token: "test-token" }}
      batchId="batch-1"
    >
      <OpenFile />
    </StatementOpenerProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open file" }));
  expect(openTab).toHaveBeenCalledWith("about:blank", "_blank");
  expect(tab.opener).toBeNull();
  expect(tab.location.replace).not.toHaveBeenCalled();

  releaseResponse?.({
    ok: true,
    json: async () => ({ url: "https://storage.example/source.pdf" }),
  });
  await waitFor(() =>
    expect(tab.location.replace).toHaveBeenCalledWith(
      "https://storage.example/source.pdf",
    ),
  );
  expect(tab.close).not.toHaveBeenCalled();
  expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
    ownership: { kind: "token", token: "test-token" },
    groupId: "batch-1",
    kind: "statement",
    index: 2,
  });
});
