/**
 * "Needs action" queue for the admin overview — the answer to "who do I chase
 * today". Pure (no DB, no "server-only") so it is unit-testable; the rows are
 * fetched by getOverview() in lib/admin/overview.ts and `now` is injected rather
 * than read from the clock, so the age thresholds are testable.
 *
 * Every category is derived from OBJECTIVE evidence — an upload row, an inbound
 * message, a Stripe failure — rather than from `leads.status`, which is maintained by
 * hand and lags reality. That is deliberate and complementary to the funnel: the
 * funnel says where volume is lost, the queue says what to do about it, and one
 * category (`drift`) exists purely to repair the funnel's own bookkeeping. It is the
 * one place the two halves of the overview touch, which is why this module imports
 * `isBeforeDocsReceived` from lib/admin/funnel.ts rather than restating the rule.
 *
 * Ordering is oldest-first inside every group: the longest-neglected item is the most
 * urgent, which is the opposite of the newest-first ordering the record tables use.
 */

import { isBeforeDocsReceived } from "@/lib/admin/funnel";
import { isTerminalLeadStatus } from "@/lib/admin/lead-status";
import { statusStyle } from "@/lib/admin/status";
import { buildConversations, type WaMessage } from "@/lib/whatsapp/thread";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * How long a lead may sit without a single document before it wants chasing.
 *
 * Operational tuning, not a go-live gate, so it lives here rather than in
 * config/admin.ts — that file is reserved for the env-driven ADMIN_DASHBOARD_ENABLED
 * flag and the role model.
 */
export const STALE_DOCS_DAYS = 7;

/** The lead columns the queue needs. A subset of `leads`, not the whole row. */
export interface QueueLeadRow {
  id: string;
  name: string | null;
  email: string | null;
  mobile: string | null;
  status: string | null;
  created_at: string | null;
}

/** The payment columns the queue needs. */
export interface QueuePaymentRow {
  id: string;
  lead_id: string | null;
  status: string | null;
  last_error: string | null;
  created_at: string | null;
}

export interface QueueItem {
  /** Stable React key — the source row's id. */
  id: string;
  leadId: string | null;
  title: string;
  detail: string;
  /** Where the work gets done, not merely where the record lives. */
  href: string;
  /** Short badge, e.g. a closed reply window or a Stripe decline code. */
  flag?: string;
  /** Epoch ms of what has been waiting; older sorts first. Null sorts last. */
  waitingSince: number | null;
}

export type ActionQueueGroupKey =
  | "unanswered"
  | "drift"
  | "stale"
  | "failed_payments";

export interface ActionQueueGroup {
  key: ActionQueueGroupKey;
  label: string;
  /** One line on why this group is actionable. */
  description: string;
  /** "View all" target for the full list. */
  href: string;
  items: QueueItem[];
}

export interface ActionQueue {
  /** Only groups with at least one item, in priority order. */
  groups: ActionQueueGroup[];
  total: number;
}

export interface ActionQueueInput {
  leads: QueueLeadRow[];
  /** Lead ids with a submitted CIS doc or a bank-statement batch. */
  docsLeadIds: Set<string>;
  /** Lead ids with a return declaration. */
  declarationLeadIds: Set<string>;
  payments: QueuePaymentRow[];
  messages: WaMessage[];
  now: number;
}

/** Human label for a lead, falling back until something is printable. */
export function leadLabel(lead: {
  id: string;
  name?: string | null;
  email?: string | null;
  mobile?: string | null;
}): string {
  const first = [lead.name, lead.email, lead.mobile]
    .map((v) => v?.trim())
    .find((v) => v);
  return first ?? `Lead ${lead.id.slice(0, 8)}`;
}

/** Parse a timestamp to epoch ms, or null when absent/unparseable. */
function epoch(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** "3 days" / "5 hours" / "just now" — coarse on purpose, this is a nudge not a clock. */
function waitedFor(since: number | null, now: number): string {
  if (since === null) return "unknown age";
  const ms = Math.max(0, now - since);
  const days = Math.floor(ms / DAY_MS);
  if (days >= 1) return `${days} day${days === 1 ? "" : "s"}`;
  const hours = Math.floor(ms / HOUR_MS);
  if (hours >= 1) return `${hours} hour${hours === 1 ? "" : "s"}`;
  return "under an hour";
}

/** Oldest-waiting first; unknown ages sink to the bottom. */
function byOldestFirst(a: QueueItem, b: QueueItem): number {
  if (a.waitingSince === null) return b.waitingSince === null ? 0 : 1;
  if (b.waitingSince === null) return -1;
  return a.waitingSince - b.waitingSince;
}

/**
 * Threads that are still work: the customer spoke last, and nobody has replied OR marked
 * the message as needing no reply. The rule itself lives on Conversation.awaitingReply so
 * this and the inbox's row dots cannot drift apart.
 *
 * Carries the 24h window through from buildConversations: once it closes, Twilio
 * refuses free-form replies and an approved template is required (not built — see
 * PHASE2.md), so a closed window changes what the admin can actually do. Those threads
 * are exactly the ones a dismissal exists for — replying to them is impossible.
 */
export function buildUnansweredInbound(
  messages: WaMessage[],
  now: number,
): QueueItem[] {
  return buildConversations(messages, now)
    .filter((c) => c.awaitingReply)
    .map((c) => {
      const since = epoch(c.lastAt);
      return {
        id: `wa:${c.contact}`,
        leadId: c.leadId,
        title: c.contact,
        detail: `Unanswered for ${waitedFor(since, now)}`,
        flag: c.windowOpen ? undefined : "24h window closed",
        // The inbox, not the lead detail: replying is the action, and a thread may
        // have no matched lead at all.
        href: "/admin/whatsapp",
        waitingSince: since,
      };
    })
    .sort(byOldestFirst);
}

/**
 * How many threads are awaiting a reply — the number the sidebar badge shows.
 *
 * Delegates to buildUnansweredInbound rather than counting for itself, so the badge and
 * the overview's action queue can never disagree about what "awaiting a reply" means. A
 * second hand-rolled count would drift silently, and the two surfaces sit side by side.
 *
 * Note what this count is NOT: it is "threads that are still work", not "messages you have
 * not looked at". Opening the inbox clears nothing — the badge is an action queue, and a
 * thread you glanced at without answering is still owed a reply. Two things clear a thread:
 * replying to it, or an admin marking it as needing no reply
 * (POST /api/admin/whatsapp/handled → whatsapp_messages.handled_at). The label must
 * therefore say "awaiting reply", never "unread".
 */
export function awaitingReplyCount(messages: WaMessage[], now: number): number {
  return buildUnansweredInbound(messages, now).length;
}

/**
 * Leads whose paperwork has arrived but whose pipeline stage was never advanced.
 *
 * This is what keeps the funnel honest: every lead listed here is one the
 * status-derived view of the world would misreport.
 */
export function buildStatusDrift(
  leads: QueueLeadRow[],
  docsLeadIds: Set<string>,
  declarationLeadIds: Set<string>,
): QueueItem[] {
  return leads
    .filter(
      (l) =>
        (docsLeadIds.has(l.id) || declarationLeadIds.has(l.id)) &&
        isBeforeDocsReceived(l.status),
    )
    .map((l) => ({
      id: `drift:${l.id}`,
      leadId: l.id,
      title: leadLabel(l),
      detail: `${
        docsLeadIds.has(l.id) ? "Documents" : "Declaration"
      } on file, status still "${statusStyle(l.status).label}"`,
      href: `/admin/leads/${l.id}`,
      waitingSince: epoch(l.created_at),
    }))
    .sort(byOldestFirst);
}

/**
 * Leads that have gone `staleDays` without a single document and are still live.
 *
 * The threshold is strict (`>`), so a lead on its Nth day exactly is not yet chased —
 * the queue should not fire on the boundary the moment the clock ticks over.
 */
export function buildStaleNoDocs(
  leads: QueueLeadRow[],
  docsLeadIds: Set<string>,
  now: number,
  staleDays: number = STALE_DOCS_DAYS,
): QueueItem[] {
  const cutoff = staleDays * DAY_MS;
  return leads
    .filter((l) => {
      if (isTerminalLeadStatus(l.status)) return false; // Finished or lost.
      if (docsLeadIds.has(l.id)) return false;
      const created = epoch(l.created_at);
      return created !== null && now - created > cutoff;
    })
    .map((l) => ({
      id: `stale:${l.id}`,
      leadId: l.id,
      title: leadLabel(l),
      detail: `No documents after ${waitedFor(epoch(l.created_at), now)}`,
      href: `/admin/leads/${l.id}`,
      waitingSince: epoch(l.created_at),
    }))
    .sort(byOldestFirst);
}

/**
 * Charges Stripe declined. `last_error` is a decline code, never PII (see the column
 * comment in 20260709120000_create_payments.sql), so it is safe to surface as a flag.
 */
export function buildFailedPayments(
  payments: QueuePaymentRow[],
  leadLabels: Map<string, string>,
): QueueItem[] {
  return payments
    .filter((p) => p.status === "failed")
    .map((p) => ({
      id: `pay:${p.id}`,
      leadId: p.lead_id,
      title:
        (p.lead_id ? leadLabels.get(p.lead_id) : null) ?? "Unmatched payment",
      detail: "Filing-fee charge failed",
      flag: p.last_error ?? undefined,
      href: p.lead_id ? `/admin/leads/${p.lead_id}` : "/admin/payments",
      waitingSince: epoch(p.created_at),
    }))
    .sort(byOldestFirst);
}

/**
 * Compose the queue. Groups are returned in priority order and EMPTY GROUPS ARE
 * DROPPED — a heading reading "0" is not information, and the caller renders an
 * all-clear state when `groups` is empty.
 */
export function buildActionQueue(input: ActionQueueInput): ActionQueue {
  const { leads, docsLeadIds, declarationLeadIds, payments, messages, now } =
    input;

  const leadLabels = new Map(leads.map((l) => [l.id, leadLabel(l)]));

  const candidates: ActionQueueGroup[] = [
    {
      key: "unanswered",
      label: "Unanswered messages",
      description: "The customer spoke last and nobody has replied.",
      href: "/admin/whatsapp",
      items: buildUnansweredInbound(messages, now),
    },
    {
      key: "failed_payments",
      label: "Failed payments",
      description: "Stripe declined the filing fee.",
      href: "/admin/payments",
      items: buildFailedPayments(payments, leadLabels),
    },
    {
      key: "drift",
      label: "Documents in, status not advanced",
      description:
        "Paperwork has arrived but the pipeline stage was never moved — these leads are under-reported in the funnel.",
      href: "/admin/leads",
      items: buildStatusDrift(leads, docsLeadIds, declarationLeadIds),
    },
    {
      key: "stale",
      label: `No documents after ${STALE_DOCS_DAYS} days`,
      description: "Captured a while ago, still nothing uploaded.",
      href: "/admin/leads",
      items: buildStaleNoDocs(leads, docsLeadIds, now),
    },
  ];

  const groups = candidates.filter((g) => g.items.length > 0);
  return {
    groups,
    total: groups.reduce((n, g) => n + g.items.length, 0),
  };
}
