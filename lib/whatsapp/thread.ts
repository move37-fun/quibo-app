/**
 * Pure WhatsApp thread/conversation logic — no DB, no "server-only", so it's
 * unit-testable and safe to import from client components. The server data layer
 * (lib/whatsapp/conversations.ts) re-exports these.
 *
 * "Contact" = the customer's number on a message: sender for inbound, recipient
 * for outbound. On quibo-test most rows are lead-unmatched, so we group by contact.
 */

export interface WaMessage {
  id: string;
  lead_id: string | null;
  direction: "inbound" | "outbound";
  channel: string;
  from_number: string | null;
  to_number: string | null;
  body: string | null;
  media_state?: "pending" | "ready" | "unavailable" | null;
  media_filename?: string | null;
  status: string | null;
  sent_at: string | null;
  /**
   * Set when staff marked this INBOUND message as needing no reply. Read only on the
   * newest message of a thread (see awaitingReply below); meaningless on an outbound row.
   */
  handled_at: string | null;
}

export interface Conversation {
  contact: string;
  leadId: string | null;
  lastBody: string | null;
  lastAt: string | null;
  lastDirection: "inbound" | "outbound";
  /**
   * Whether this thread is work: the customer spoke last AND nobody has marked that
   * message as needing no reply. THE one rule behind the sidebar badge, the overview's
   * unanswered group and the inbox row dots — read this rather than restating it, so the
   * three surfaces cannot disagree about a single thread.
   */
  awaitingReply: boolean;
  count: number;
  /** True when the last inbound message is within Twilio's 24h free-form window. */
  windowOpen: boolean;
}

/** The customer's number on a message. */
export function contactOf(m: WaMessage): string | null {
  return m.direction === "inbound" ? m.from_number : m.to_number;
}

/** Whether the newest inbound message in a thread is within `hours` of `now`. */
export function isWindowOpen(
  messages: WaMessage[],
  now: number,
  hours = 24,
): boolean {
  const lastInbound = messages
    .filter((m) => m.direction === "inbound" && m.sent_at)
    .reduce<number>(
      (max, m) => Math.max(max, Date.parse(m.sent_at as string)),
      0,
    );
  if (!lastInbound) return false;
  return now - lastInbound <= hours * 60 * 60 * 1000;
}

/**
 * Deterministic message ordering, oldest to newest: by `sent_at`, then by `id` as a
 * stable tiebreak. Shared by threadFor and buildConversations so the two can never
 * disagree about which message is newest — the property `awaitingReply` depends on.
 *
 * Two defects this replaces: (a) `Date.parse(a.sent_at ?? "") - Date.parse(b.sent_at ?? "")`
 * had no secondary key, so two messages sharing a `sent_at` (Twilio's `dateSent`, which the
 * backfill writes, is only second-resolution, so exact ties are realistic) sorted in
 * whatever order they happened to arrive in — not a property of the messages themselves.
 * (b) `Date.parse(null ?? "")` is NaN, and a comparator that can return NaN is not a valid
 * ECMA-262 comparison function, making the sort's behaviour on a null `sent_at` unspecified.
 *
 * A null/unparseable `sent_at` sorts as OLDEST, never newest: we do not know when that
 * message arrived, so it must never win the "newest message" position that `awaitingReply`
 * reads to decide whether a thread still needs a reply.
 */
export function compareBySentAt(a: WaMessage, b: WaMessage): number {
  const at = Date.parse(a.sent_at ?? "");
  const bt = Date.parse(b.sent_at ?? "");
  // NaN (missing/unparseable) becomes -Infinity, not 0 or the raw NaN — subtracting
  // -Infinity from a finite number, or from another -Infinity (handled by the equality
  // check below, so we never compute -Infinity - -Infinity), never yields NaN.
  const aKey = Number.isNaN(at) ? Number.NEGATIVE_INFINITY : at;
  const bKey = Number.isNaN(bt) ? Number.NEGATIVE_INFINITY : bt;
  if (aKey !== bKey) return aKey - bKey;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Messages for one contact, oldest-first. */
export function threadFor(messages: WaMessage[], contact: string): WaMessage[] {
  return messages.filter((m) => contactOf(m) === contact).sort(compareBySentAt);
}

/**
 * Marks a message that exists only in the browser — see mergeThreadMessages.
 * Server ids are uuids, so this prefix can never collide with one.
 */
export const LOCAL_ID_PREFIX = "local-";

/**
 * Reconcile a freshly re-rendered server thread with what the browser is showing.
 *
 * Server rows are truth, with one exception that must survive: when Twilio accepts a
 * message and the whatsapp_messages INSERT then fails (the `persisted: false` branch of
 * POST /api/admin/whatsapp/send), the customer HAS been messaged and no server row will
 * ever appear for it. Because the inbox now re-reads itself on a timer, replacing state
 * wholesale would make that message vanish within seconds and invite staff to send it
 * again — so local-only rows are carried forward instead.
 *
 * Generic over `{ id }` rather than typed to WaMessage: the client holds the narrower
 * ChatMessage shape, and this only ever inspects ids.
 */
export function mergeThreadMessages<T extends { id: string }>(
  server: T[],
  shown: T[],
): T[] {
  // Excluding ids the server already has keeps the result's ids unique, which matters
  // because they're React keys — a concat alone could render the same message twice.
  const serverIds = new Set(server.map((m) => m.id));
  const localOnly = shown.filter(
    (m) => m.id.startsWith(LOCAL_ID_PREFIX) && !serverIds.has(m.id),
  );
  // Same array back when there's nothing to carry — lets React skip a re-render on the
  // common poll where the thread hasn't changed.
  if (localOnly.length === 0) return server;
  return [...server, ...localOnly];
}

/** Build the conversation list from all messages, newest-activity first. */
export function buildConversations(
  messages: WaMessage[],
  now: number,
): Conversation[] {
  const byContact = new Map<string, WaMessage[]>();
  for (const m of messages) {
    const contact = contactOf(m);
    if (!contact) continue;
    const list = byContact.get(contact);
    if (list) list.push(m);
    else byContact.set(contact, [m]);
  }
  const convos: Conversation[] = [];
  for (const [contact, msgs] of byContact) {
    const sorted = [...msgs].sort(compareBySentAt);
    const last = sorted[sorted.length - 1];
    convos.push({
      contact,
      leadId: msgs.find((m) => m.lead_id)?.lead_id ?? null,
      lastBody: last.body,
      lastAt: last.sent_at,
      lastDirection: last.direction,
      // `last` is the newest message, so a dismissal is scoped to it: the next inbound
      // message arrives with handled_at null and re-raises the thread by itself.
      awaitingReply: last.direction === "inbound" && !last.handled_at,
      count: msgs.length,
      windowOpen: isWindowOpen(sorted, now),
    });
  }
  return convos.sort(
    (a, b) => Date.parse(b.lastAt ?? "") - Date.parse(a.lastAt ?? ""),
  );
}
