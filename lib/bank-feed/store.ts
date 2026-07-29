/**
 * Bank-feed connection + transaction persistence.
 *
 * Everything that mints a connect link, starts a consent round-trip, or records pulled
 * transactions goes through `BankFeedStore`. Use `getBankFeedStore()` (server-side) to get
 * the right implementation: Supabase-backed when configured, otherwise the in-memory stub
 * for local dev / tests. Call sites never branch on the implementation.
 * Mirrors lib/cis-documents/store.ts and lib/leads/store.ts.
 *
 * ── LOGGING RULES (this module handles bank data) ──────────────────────────────
 * NEVER log: the OAuth `code`, any access token, a transaction description or merchant
 * name, or the raw `state`. Counts and opaque ids only. A transaction description is a
 * record of where someone shops — it is personal data, not debug output.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CONNECT_LINK_TTL_HOURS,
  OAUTH_STATE_TTL_MINUTES,
} from "@/config/bank-feed";
import { readEnv } from "@/lib/env";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { BankTransaction } from "./types";

export interface CreateLinkResult {
  ok: boolean;
  /** Absolute link to send to the subbie, e.g. https://quibo.co.uk/connect/<token>. */
  link?: string;
  error?: string;
}

/** Outcome of resolving a connect-link token for the landing page. Never carries PII. */
export type ResolveLinkResult =
  | { status: "valid" }
  | { status: "not_found" }
  | { status: "expired" }
  | { status: "used" };

export interface StartResult {
  ok: boolean;
  /** The freshly minted OAuth state to put on the auth URL. */
  state?: string;
  error?: string;
}

export interface ClaimStateResult {
  ok: boolean;
  connectionId?: string;
  /**
   * The provider session handle stored at /start, if the provider needed one.
   * Plaid's link_token comes back here; TrueLayer leaves it undefined.
   */
  providerSessionRef?: string;
  error?: string;
}

export interface RecordResult {
  ok: boolean;
  inserted?: number;
  error?: string;
}

export interface BankFeedStore {
  /**
   * Mint a single-use, expiring connect link for an existing lead.
   *
   * `providerId` is written to the row explicitly. It used to rely on the
   * column's `default 'truelayer'`, which was silently wrong the moment a
   * second provider existed — the default has been dropped.
   */
  createConnectLink(
    leadId: string,
    providerId: string,
  ): Promise<CreateLinkResult>;
  /** Classify a connect-link token for the landing page. */
  resolveLink(linkToken: string): Promise<ResolveLinkResult>;
  /** Mint + store a short-lived OAuth state against a valid, unconsumed link. */
  startConnection(linkToken: string): Promise<StartResult>;
  /**
   * Store the provider's session handle against a freshly minted state, before
   * the customer is redirected.
   *
   * Separate from startConnection because the provider needs the `state` to
   * build its session (Plaid puts it on the completion redirect URI), so the
   * state must exist first. Returns false when the write failed — the caller
   * must then abort rather than redirect, because a callback that cannot find
   * its session handle has no way to finish.
   */
  attachProviderSession(state: string, sessionRef: string): Promise<boolean>;
  /** Atomically verify + consume an OAuth state. The authoritative replay guard. */
  claimState(state: string): Promise<ClaimStateResult>;
  /** Store the pulled transactions and mark the connection connected. */
  recordTransactions(
    connectionId: string,
    accountCount: number,
    transactions: BankTransaction[],
  ): Promise<RecordResult>;
  /** Mark a connection failed with a short machine code (never a provider message). */
  markFailed(connectionId: string, errorCode: string): Promise<void>;
}

/**
 * One friendly, non-revealing message for every invalid/expired/used case, so the
 * endpoint cannot be used to probe which tokens exist. Same reasoning as
 * INVALID_TOKEN_MESSAGE in lib/cis-documents/store.ts.
 */
export const INVALID_LINK_MESSAGE =
  "This link has already been used or has expired. Ask Quibo for a fresh one.";

/** Marker raised by the claim_bank_feed_state RPC when the state is unusable. */
const INVALID_STATE_MARKER = "bank_feed_invalid_state";

/** ms helpers, kept here so both implementations agree on the TTLs. */
const linkExpiryFrom = (now: number) =>
  new Date(now + CONNECT_LINK_TTL_HOURS * 3600_000);
const stateExpiryFrom = (now: number) =>
  new Date(now + OAUTH_STATE_TTL_MINUTES * 60_000);

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance — enough for
 * local dev and tests. Enforces the same single-use and expiry rules as the Supabase
 * implementation so tests exercise real semantics, not a permissive fake.
 */
class MemoryBankFeedStore implements BankFeedStore {
  private connections = new Map<
    string,
    {
      id: string;
      providerId: string;
      linkExpiresAt: number;
      state?: string;
      stateExpiresAt?: number;
      /** Provider session handle attached at /start (Plaid's link_token). */
      providerSessionRef?: string;
      consumed: boolean;
      status: "pending" | "connected" | "failed";
      transactions: number;
    }
  >();
  /** state -> linkToken, so claimState can find its connection. */
  private statesToLink = new Map<string, string>();

  async createConnectLink(
    leadId: string,
    providerId: string,
  ): Promise<CreateLinkResult> {
    if (!leadId || leadId.trim().length === 0) {
      return { ok: false, error: "A lead id is required." };
    }
    const linkToken = crypto.randomUUID();
    this.connections.set(linkToken, {
      id: crypto.randomUUID(),
      providerId,
      linkExpiresAt: linkExpiryFrom(Date.now()).getTime(),
      consumed: false,
      status: "pending",
      transactions: 0,
    });
    const base = (readEnv("BASE_URL") ?? "http://localhost:3000").replace(
      /\/+$/,
      "",
    );
    console.info("[bank-feed] connect link minted (stub, not persisted)", {
      leadId,
    });
    return { ok: true, link: `${base}/connect/${linkToken}` };
  }

  async resolveLink(linkToken: string): Promise<ResolveLinkResult> {
    const row = this.connections.get(linkToken);
    if (!row) return { status: "not_found" };
    if (row.consumed) return { status: "used" };
    if (row.linkExpiresAt <= Date.now()) return { status: "expired" };
    return { status: "valid" };
  }

  async startConnection(linkToken: string): Promise<StartResult> {
    const row = this.connections.get(linkToken);
    if (!row || row.consumed || row.linkExpiresAt <= Date.now()) {
      return { ok: false, error: INVALID_LINK_MESSAGE };
    }
    const state = crypto.randomUUID();
    row.state = state;
    row.stateExpiresAt = stateExpiryFrom(Date.now()).getTime();
    this.statesToLink.set(state, linkToken);
    return { ok: true, state };
  }

  async attachProviderSession(
    state: string,
    sessionRef: string,
  ): Promise<boolean> {
    const linkToken = this.statesToLink.get(state);
    const row = linkToken ? this.connections.get(linkToken) : undefined;
    if (!row) return false;
    row.providerSessionRef = sessionRef;
    return true;
  }

  async claimState(state: string): Promise<ClaimStateResult> {
    const linkToken = this.statesToLink.get(state);
    const row = linkToken ? this.connections.get(linkToken) : undefined;
    // Same conditions as the SQL guard: right state, not yet consumed, not expired.
    if (
      !row ||
      row.state !== state ||
      row.consumed ||
      (row.stateExpiresAt ?? 0) <= Date.now()
    ) {
      return { ok: false, error: INVALID_LINK_MESSAGE };
    }
    row.consumed = true;
    return {
      ok: true,
      connectionId: row.id,
      providerSessionRef: row.providerSessionRef,
    };
  }

  async recordTransactions(
    connectionId: string,
    accountCount: number,
    transactions: BankTransaction[],
  ): Promise<RecordResult> {
    for (const row of this.connections.values()) {
      if (row.id === connectionId) {
        row.transactions = transactions.length;
        row.status = "connected";
        // Counts only — never a description or merchant name.
        console.info(
          "[bank-feed] transactions recorded (stub, not persisted)",
          {
            connectionId,
            accountCount,
            transactions: transactions.length,
          },
        );
        return { ok: true, inserted: transactions.length };
      }
    }
    return { ok: false, error: "No matching connection." };
  }

  async markFailed(connectionId: string, errorCode: string): Promise<void> {
    for (const row of this.connections.values()) {
      if (row.id === connectionId) {
        row.status = "failed";
        console.warn("[bank-feed] connection failed (stub)", {
          connectionId,
          errorCode,
        });
        return;
      }
    }
  }
}

export const memoryBankFeedStore: BankFeedStore = new MemoryBankFeedStore();

/**
 * Supabase-backed store. Uses the service-role client (RLS-bypassing), so it must only
 * run server-side. The single-use state claim runs in Postgres
 * (public.claim_bank_feed_state) because a read-then-write here would let two concurrent
 * callbacks both through.
 */
export class SupabaseBankFeedStore implements BankFeedStore {
  constructor(private readonly client: SupabaseClient) {}

  async createConnectLink(
    leadId: string,
    providerId: string,
  ): Promise<CreateLinkResult> {
    if (!leadId || leadId.trim().length === 0) {
      return { ok: false, error: "A lead id is required." };
    }

    const base = readEnv("BASE_URL")?.replace(/\/+$/, "");
    if (!base) {
      // No silent localhost fallback — a localhost link must never reach a customer.
      console.error(
        "[bank-feed] BASE_URL is not configured; cannot mint an absolute link",
      );
      return {
        ok: false,
        error: "Connect links aren't configured. Please try again later.",
      };
    }

    // Confirm the lead exists before minting a capability against it.
    const { data: lead, error: leadError } = await this.client
      .from("leads")
      .select("id")
      .eq("id", leadId)
      .maybeSingle();
    if (leadError) {
      console.error("[bank-feed] lead lookup failed", leadError.message);
      return {
        ok: false,
        error: "Could not create the link. Please try again.",
      };
    }
    if (!lead) return { ok: false, error: "No matching lead." };

    const linkToken = crypto.randomUUID();
    const { error: insertError } = await this.client
      .from("bank_feed_connections")
      .insert({
        lead_id: leadId,
        link_token: linkToken,
        link_expires_at: linkExpiryFrom(Date.now()).toISOString(),
        // Written explicitly. The column's `default 'truelayer'` was dropped in
        // 20260801090000 — a default is a lie once a second provider exists,
        // and a mislabelled row misattributes where a customer's data came from.
        provider: providerId,
      });
    if (insertError) {
      console.error("[bank-feed] link insert failed", insertError.message);
      return {
        ok: false,
        error: "Could not create the link. Please try again.",
      };
    }

    return { ok: true, link: `${base}/connect/${linkToken}` };
  }

  async resolveLink(linkToken: string): Promise<ResolveLinkResult> {
    if (!linkToken) return { status: "not_found" };

    const { data, error } = await this.client
      .from("bank_feed_connections")
      .select("link_expires_at, consumed_at")
      .eq("link_token", linkToken)
      .maybeSingle();

    if (error) {
      console.error("[bank-feed] link lookup failed", error.message);
      return { status: "not_found" };
    }
    if (!data) return { status: "not_found" };
    if (data.consumed_at) return { status: "used" };
    if (new Date(data.link_expires_at).getTime() <= Date.now())
      return { status: "expired" };
    return { status: "valid" };
  }

  async startConnection(linkToken: string): Promise<StartResult> {
    // Pre-check so an obviously dead link fails before we mint anything. The RPC's WHERE
    // clause at claim time remains the authoritative guard.
    const resolved = await this.resolveLink(linkToken);
    if (resolved.status !== "valid") {
      return { ok: false, error: INVALID_LINK_MESSAGE };
    }

    const state = crypto.randomUUID();
    const { error } = await this.client
      .from("bank_feed_connections")
      .update({
        state,
        state_expires_at: stateExpiryFrom(Date.now()).toISOString(),
      })
      .eq("link_token", linkToken)
      .is("consumed_at", null);

    if (error) {
      console.error("[bank-feed] state mint failed", error.message);
      return { ok: false, error: "Could not start the connection." };
    }
    return { ok: true, state };
  }

  async attachProviderSession(
    state: string,
    sessionRef: string,
  ): Promise<boolean> {
    // Scoped by `consumed_at is null` so a session handle can never be written
    // onto an already-claimed connection.
    //
    // `.select()` is not decoration: an UPDATE that matches NO rows is not an
    // error in Postgres, so without reading back the affected rows this would
    // report success having written nothing — and the caller would redirect the
    // customer into a callback that can never find its session handle.
    const { data, error } = await this.client
      .from("bank_feed_connections")
      .update({ provider_session_ref: sessionRef })
      .eq("state", state)
      .is("consumed_at", null)
      .select("id");

    if (error) {
      // Message only — never the state or the handle.
      console.error(
        "[bank-feed] provider session attach failed",
        error.message,
      );
      return false;
    }
    if (!data || data.length === 0) {
      console.error(
        "[bank-feed] provider session attach matched no connection",
      );
      return false;
    }
    return true;
  }

  async claimState(state: string): Promise<ClaimStateResult> {
    if (!state) return { ok: false, error: INVALID_LINK_MESSAGE };

    const { data, error } = await this.client.rpc("claim_bank_feed_state", {
      p_state: state,
    });

    if (error) {
      // The static marker means not found / already consumed / expired. Never log the
      // state itself.
      if (error.message.includes(INVALID_STATE_MARKER)) {
        return { ok: false, error: INVALID_LINK_MESSAGE };
      }
      console.error("[bank-feed] claim_bank_feed_state failed");
      return { ok: false, error: "Could not complete the connection." };
    }

    // The RPC returns a one-row TABLE (it hands back the provider session handle
    // alongside the id), so supabase-js gives an array here — not the bare uuid
    // the pre-Plaid version returned.
    const row = Array.isArray(data)
      ? (data[0] as
          | { connection_id?: string; provider_session_ref?: string | null }
          | undefined)
      : undefined;
    if (!row?.connection_id) return { ok: false, error: INVALID_LINK_MESSAGE };
    return {
      ok: true,
      connectionId: row.connection_id,
      providerSessionRef: row.provider_session_ref ?? undefined,
    };
  }

  async recordTransactions(
    connectionId: string,
    accountCount: number,
    transactions: BankTransaction[],
  ): Promise<RecordResult> {
    if (transactions.length > 0) {
      // upsert on (connection_id, provider_transaction_id) keeps a re-run idempotent —
      // a double-insert would silently double an expense total.
      const { error } = await this.client.from("bank_feed_transactions").upsert(
        transactions.map((t) => ({
          connection_id: connectionId,
          account_id: t.accountId,
          provider_transaction_id: t.id,
          occurred_at: t.timestamp || null,
          description: t.description,
          merchant_name: t.merchantName ?? null,
          provider_category: t.providerCategory ?? null,
          amount: t.amount,
          currency: t.currency,
        })),
        { onConflict: "connection_id,provider_transaction_id" },
      );
      if (error) {
        // Message only — the payload carries descriptions and must never be logged.
        console.error("[bank-feed] transaction insert failed", error.message);
        return { ok: false, error: "Could not save your transactions." };
      }
    }

    const { error: statusError } = await this.client
      .from("bank_feed_connections")
      .update({
        status: "connected",
        account_count: accountCount,
        transaction_count: transactions.length,
      })
      .eq("id", connectionId);
    if (statusError) {
      console.error(
        "[bank-feed] connection status update failed",
        statusError.message,
      );
    }

    return { ok: true, inserted: transactions.length };
  }

  async markFailed(connectionId: string, errorCode: string): Promise<void> {
    const { error } = await this.client
      .from("bank_feed_connections")
      .update({ status: "failed", error_code: errorCode })
      .eq("id", connectionId);
    if (error) {
      console.error("[bank-feed] markFailed update failed", error.message);
    }
  }
}

/**
 * Return the active bank-feed store for the current environment (server-side only).
 * Supabase when configured; the in-memory stub otherwise.
 */
export function getBankFeedStore(): BankFeedStore {
  const client = getServiceSupabase();
  return client ? new SupabaseBankFeedStore(client) : memoryBankFeedStore;
}
