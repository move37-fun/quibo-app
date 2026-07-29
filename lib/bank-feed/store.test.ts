import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INVALID_LINK_MESSAGE, memoryBankFeedStore } from "./store";
import type { BankTransaction } from "./types";

/** Mint a fresh link from the stub and pull the token out of the returned URL. */
async function mintLink(): Promise<string> {
  const result = await memoryBankFeedStore.createConnectLink(
    crypto.randomUUID(),
    "truelayer",
  );
  if (!result.ok || !result.link) throw new Error("mint failed");
  return result.link.split("/connect/")[1];
}

/** A transaction carrying the kind of detail that must never reach a log. */
const sensitiveTxn = (id: string): BankTransaction => ({
  id,
  accountId: "acc-1",
  timestamp: "2025-06-01T09:00:00Z",
  description: "ALCOHOLICS ANONYMOUS SUBSCRIPTION",
  amount: -12.5,
  currency: "GBP",
  merchantName: "A Very Private Merchant",
  providerCategory: "SHOPPING",
});

describe("createConnectLink", () => {
  it("returns an absolute /connect/<token> link", async () => {
    const result = await memoryBankFeedStore.createConnectLink(
      "lead-1",
      "truelayer",
    );
    expect(result.ok).toBe(true);
    expect(result.link).toMatch(/\/connect\/[0-9a-f-]{36}$/);
  });

  it("refuses a blank lead id", async () => {
    expect(
      (await memoryBankFeedStore.createConnectLink("", "truelayer")).ok,
    ).toBe(false);
    expect(
      (await memoryBankFeedStore.createConnectLink("   ", "truelayer")).ok,
    ).toBe(false);
  });

  it("mints a distinct token each time", async () => {
    expect(await mintLink()).not.toBe(await mintLink());
  });
});

describe("resolveLink", () => {
  it("reports a fresh link as valid", async () => {
    expect(await memoryBankFeedStore.resolveLink(await mintLink())).toEqual({
      status: "valid",
    });
  });

  it("reports an unknown token as not_found rather than leaking anything", async () => {
    expect(await memoryBankFeedStore.resolveLink("nope")).toEqual({
      status: "not_found",
    });
  });

  it("reports a consumed link as used", async () => {
    const token = await mintLink();
    const { state } = await memoryBankFeedStore.startConnection(token);
    await memoryBankFeedStore.claimState(state as string);
    expect(await memoryBankFeedStore.resolveLink(token)).toEqual({
      status: "used",
    });
  });
});

describe("startConnection", () => {
  it("mints a state distinct from the link token — they are different secrets", async () => {
    const token = await mintLink();
    const { ok, state } = await memoryBankFeedStore.startConnection(token);
    expect(ok).toBe(true);
    expect(state).toBeTruthy();
    expect(state).not.toBe(token);
  });

  it("refuses an unknown link", async () => {
    const result = await memoryBankFeedStore.startConnection("nope");
    expect(result.ok).toBe(false);
    expect(result.error).toBe(INVALID_LINK_MESSAGE);
  });

  it("refuses a link whose connection was already consumed", async () => {
    const token = await mintLink();
    const first = await memoryBankFeedStore.startConnection(token);
    await memoryBankFeedStore.claimState(first.state as string);
    expect((await memoryBankFeedStore.startConnection(token)).ok).toBe(false);
  });
});

describe("attachProviderSession", () => {
  it("hands the stored session handle back at claim time", async () => {
    // Plaid's whole callback depends on this round-trip: it returns no code, so
    // the link_token stored here is the only way to recover the session.
    const token = await mintLink();
    const { state } = await memoryBankFeedStore.startConnection(token);
    expect(
      await memoryBankFeedStore.attachProviderSession(
        state as string,
        "link-sandbox-abc",
      ),
    ).toBe(true);

    const claimed = await memoryBankFeedStore.claimState(state as string);
    expect(claimed.providerSessionRef).toBe("link-sandbox-abc");
  });

  it("reports failure when no connection matches, rather than silently writing nothing", async () => {
    // A no-op UPDATE is not an error in Postgres. If this returned true the
    // caller would redirect the customer into a callback that can never finish.
    expect(
      await memoryBankFeedStore.attachProviderSession("forged", "link-x"),
    ).toBe(false);
  });

  it("leaves the handle undefined for a provider that never attached one", async () => {
    // TrueLayer's path: no session handle, and that is not an error.
    const token = await mintLink();
    const { state } = await memoryBankFeedStore.startConnection(token);
    const claimed = await memoryBankFeedStore.claimState(state as string);
    expect(claimed.ok).toBe(true);
    expect(claimed.providerSessionRef).toBeUndefined();
  });
});

describe("claimState — the replay guard", () => {
  it("accepts a fresh state once", async () => {
    const { state } = await memoryBankFeedStore.startConnection(
      await mintLink(),
    );
    const claimed = await memoryBankFeedStore.claimState(state as string);
    expect(claimed.ok).toBe(true);
    expect(claimed.connectionId).toBeTruthy();
  });

  it("REJECTS the same state a second time — a replayed callback must lose", async () => {
    const { state } = await memoryBankFeedStore.startConnection(
      await mintLink(),
    );
    expect((await memoryBankFeedStore.claimState(state as string)).ok).toBe(
      true,
    );
    const replay = await memoryBankFeedStore.claimState(state as string);
    expect(replay.ok).toBe(false);
    expect(replay.connectionId).toBeUndefined();
  });

  it("rejects a state that was never issued", async () => {
    expect((await memoryBankFeedStore.claimState("forged-state")).ok).toBe(
      false,
    );
  });

  it("rejects a blank state", async () => {
    expect((await memoryBankFeedStore.claimState("")).ok).toBe(false);
  });

  it("gives the same message for forged and consumed states — no probing oracle", async () => {
    const { state } = await memoryBankFeedStore.startConnection(
      await mintLink(),
    );
    await memoryBankFeedStore.claimState(state as string);
    const consumed = await memoryBankFeedStore.claimState(state as string);
    const forged = await memoryBankFeedStore.claimState("forged-state");
    expect(consumed.error).toBe(forged.error);
  });
});

describe("claimState — expiry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("rejects a state older than OAUTH_STATE_TTL_MINUTES", async () => {
    vi.setSystemTime(new Date("2026-07-28T10:00:00.000Z"));
    const { state } = await memoryBankFeedStore.startConnection(
      await mintLink(),
    );

    // 16 minutes later — past the 15-minute window.
    vi.setSystemTime(new Date("2026-07-28T10:16:00.000Z"));
    expect((await memoryBankFeedStore.claimState(state as string)).ok).toBe(
      false,
    );
  });

  it("still accepts a state inside the window", async () => {
    vi.setSystemTime(new Date("2026-07-28T10:00:00.000Z"));
    const { state } = await memoryBankFeedStore.startConnection(
      await mintLink(),
    );

    vi.setSystemTime(new Date("2026-07-28T10:05:00.000Z"));
    expect((await memoryBankFeedStore.claimState(state as string)).ok).toBe(
      true,
    );
  });
});

describe("recordTransactions", () => {
  it("records the count against the connection", async () => {
    const { state } = await memoryBankFeedStore.startConnection(
      await mintLink(),
    );
    const { connectionId } = await memoryBankFeedStore.claimState(
      state as string,
    );
    const result = await memoryBankFeedStore.recordTransactions(
      connectionId as string,
      2,
      [sensitiveTxn("t-1"), sensitiveTxn("t-2")],
    );
    expect(result.ok).toBe(true);
    expect(result.inserted).toBe(2);
  });

  it("accepts an empty pull — a subbie may genuinely have no transactions in range", async () => {
    const { state } = await memoryBankFeedStore.startConnection(
      await mintLink(),
    );
    const { connectionId } = await memoryBankFeedStore.claimState(
      state as string,
    );
    const result = await memoryBankFeedStore.recordTransactions(
      connectionId as string,
      1,
      [],
    );
    expect(result.ok).toBe(true);
    expect(result.inserted).toBe(0);
  });

  it("refuses an unknown connection id", async () => {
    expect(
      (await memoryBankFeedStore.recordTransactions("nope", 1, [])).ok,
    ).toBe(false);
  });
});

describe("logging hygiene", () => {
  it("never logs a transaction description, merchant, or the state", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const token = await mintLink();
    const { state } = await memoryBankFeedStore.startConnection(token);
    const { connectionId } = await memoryBankFeedStore.claimState(
      state as string,
    );
    await memoryBankFeedStore.recordTransactions(connectionId as string, 1, [
      sensitiveTxn("t-1"),
    ]);
    await memoryBankFeedStore.markFailed(connectionId as string, "some_code");

    const logged = JSON.stringify([...info.mock.calls, ...warn.mock.calls]);
    expect(logged).not.toContain("ALCOHOLICS ANONYMOUS SUBSCRIPTION");
    expect(logged).not.toContain("A Very Private Merchant");
    expect(logged).not.toContain(state as string);

    info.mockRestore();
    warn.mockRestore();
  });
});
