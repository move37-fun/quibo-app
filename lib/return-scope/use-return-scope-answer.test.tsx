// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useReturnScopeAnswer } from "./use-return-scope-answer";

const proof = { kind: "token", token: "synthetic-private-token" } as const;
const view = (answer: string, seq = 1) => ({
  id: `saved-${seq}`,
  answer,
  seq,
  submittedAt: "2026-10-21T12:00:00Z",
});
const ok = (body: unknown) => Response.json({ ok: true, ...(body as object) });
let send: ReturnType<typeof vi.fn>;
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal("crypto", webcrypto);
  send = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    return body.action === "read"
      ? ok({ latest: null })
      : ok({ acknowledgedId: body.id, latest: view(body.answer) });
  });
  vi.stubGlobal("fetch", send);
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});
it("saves every Yes, No, Yes change as a separate event", async () => {
  const { result } = renderHook(() => useReturnScopeAnswer(proof));
  await waitFor(() => expect(result.current.disabled).toBe(false));
  for (const answer of ["yes", "no", "yes"] as const) {
    act(() => result.current.change(answer));
    await waitFor(() => expect(result.current.disabled).toBe(false));
  }
  const writes = send.mock.calls
    .map((call: unknown[]) => JSON.parse(String((call[1] as RequestInit).body)))
    .filter((body) => body.action === "record");
  expect(writes.map((body) => body.answer)).toEqual(["yes", "no", "yes"]);
  expect(new Set(writes.map((body) => body.id)).size).toBe(3);
});
it("locks the table immediately during a pending or failed change, and retries the same event", async () => {
  send
    .mockResolvedValueOnce(ok({ latest: view("no") }))
    .mockRejectedValueOnce(new Error("offline"));
  const { result } = renderHook(() => useReturnScopeAnswer(proof));
  await waitFor(() => expect(result.current.canOpenTable).toBe(true));
  act(() => result.current.change("yes"));
  expect(result.current.canOpenTable).toBe(false);
  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(result.current.disabled).toBe(true);
  const first = JSON.parse(String(send.mock.calls[1][1].body));
  expect(JSON.stringify(sessionStorage)).not.toContain(proof.token);
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.error).toBeNull());
  const retry = JSON.parse(String(send.mock.calls[2][1].body));
  expect(retry.id).toBe(first.id);
  expect(result.current.value).toBe("yes");
});
it("resumes an unacknowledged event after remount instead of losing it", async () => {
  send
    .mockResolvedValueOnce(ok({ latest: null }))
    .mockRejectedValueOnce(new Error("offline"));
  const first = renderHook(() => useReturnScopeAnswer(proof));
  await waitFor(() => expect(first.result.current.disabled).toBe(false));
  act(() => first.result.current.change("yes"));
  await waitFor(() => expect(first.result.current.error).toBeTruthy());
  const id = JSON.parse(String(send.mock.calls[1][1].body)).id;
  first.unmount();
  const second = renderHook(() =>
    useReturnScopeAnswer({ token: proof.token, kind: proof.kind }),
  );
  await waitFor(() => expect(second.result.current.value).toBe("yes"));
  await waitFor(() => expect(second.result.current.disabled).toBe(false));
  expect(JSON.parse(String(send.mock.calls[2][1].body)).id).toBe(id);
});
it("uses the server's current head after replaying an obsolete No", async () => {
  send
    .mockResolvedValueOnce(ok({ latest: null }))
    .mockImplementationOnce(async (_url: string, init: RequestInit) =>
      ok({
        acknowledgedId: JSON.parse(String(init.body)).id,
        latest: view("yes", 2),
      }),
    );
  const { result } = renderHook(() => useReturnScopeAnswer(proof));
  await waitFor(() => expect(result.current.disabled).toBe(false));
  act(() => result.current.change("no"));
  await waitFor(() => expect(result.current.disabled).toBe(false));
  expect(result.current.value).toBe("yes");
  expect(result.current.canOpenTable).toBe(false);
});

it("never exposes a previous case's saved No during the first render of another case", async () => {
  send.mockResolvedValueOnce(ok({ latest: view("no") }));
  const renders: { token: string; unlocked: boolean }[] = [];
  const hook = renderHook(
    ({ token }) => {
      const state = useReturnScopeAnswer({ kind: "token", token });
      renders.push({ token, unlocked: state.canOpenTable });
      return state;
    },
    { initialProps: { token: "first-case" } },
  );
  await waitFor(() => expect(hook.result.current.canOpenTable).toBe(true));
  renders.length = 0;
  hook.rerender({ token: "second-case" });
  expect(renders[0]).toEqual({ token: "second-case", unlocked: false });
});

it("retains an opened guide during a focus recheck, then removes it for a saved Yes", async () => {
  let finishRead!: (response: Response) => void;
  let deferRead = false;
  send.mockImplementation(async () => {
    if (!deferRead) return ok({ latest: view("no") });
    return new Promise<Response>((resolve) => {
      finishRead = resolve;
    });
  });
  const { result } = renderHook(() => useReturnScopeAnswer(proof));
  await waitFor(() => expect(result.current.canOpenTable).toBe(true));
  deferRead = true;
  act(() => window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(result.current.loading).toBe(true));
  expect(result.current.canOpenTable).toBe(false);
  expect(result.current.keepTableMounted).toBe(true);
  await act(async () => finishRead(ok({ latest: view("yes", 2) })));
  expect(result.current.keepTableMounted).toBe(false);
});
