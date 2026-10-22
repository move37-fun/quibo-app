/**
 * Cross-source search for the admin command palette (server-only).
 *
 * Three sources, one term: leads, contact enquiries, and WhatsApp contacts. Kept out of
 * lib/admin/data.ts because that module is deliberately generic transport (table name +
 * projection) and these are three source-specific queries with their own shapes.
 *
 * ---------------------------------------------------------------------------
 * No `or=(...)` filter is ever built from the search term.
 * ---------------------------------------------------------------------------
 * PostgREST's `or` is a comma-and-paren grammar, so interpolating user input into it is
 * filter injection with extra steps — a term containing `,` or `)` stops being a value
 * and starts being syntax. Each column therefore gets its own `.ilike()` call, whose
 * value is a plain query parameter with no grammar to escape into, and the results are
 * merged here. That is the fix at cause; the LIKE-metacharacter escaping in
 * lib/admin/search-query.ts handles what's left (`%`, `_`, `\`, `*`).
 *
 * Projections are explicit and minimal, same rule as lib/admin/tables.ts: never `*`, and
 * nothing encrypted. Every query is capped, so no search can pull a whole table.
 */

import "server-only";
import { getAdminSupabase } from "@/lib/admin/data";
import { customerNumber } from "@/lib/admin/phone";
import type { ParsedSearchQuery } from "@/lib/admin/search-query";

/** Per-source result caps, so one chatty source can't crowd the palette. */
export const LEAD_HIT_LIMIT = 8;
export const ENQUIRY_HIT_LIMIT = 5;
export const CONVERSATION_HIT_LIMIT = 5;

/**
 * How many message rows each WhatsApp query may scan before contacts are derived. A
 * contact can have hundreds of messages, so the row cap and the contact cap are
 * different numbers — capping only the contacts would make one busy thread starve the
 * rest.
 */
const CONVERSATION_SCAN_CAP = 200;

export interface LeadHit {
  id: string;
  name: string | null;
  email: string | null;
  mobile: string | null;
  created_at: string | null;
}

export interface EnquiryHit {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  created_at: string | null;
}

export interface ConversationHit {
  /** The customer's number in E.164 — the `?c=` value the inbox page expects. */
  contact: string;
  /** Null when no lead matches this number: the thing only this source can find. */
  leadId: string | null;
  lastBody: string | null;
  lastAt: string | null;
}

export interface SearchResults {
  leads: LeadHit[];
  enquiries: EnquiryHit[];
  conversations: ConversationHit[];
}

const LEAD_SELECT = "id, name, email, mobile, created_at";
const ENQUIRY_SELECT = "id, name, email, phone, created_at";
const MESSAGE_SELECT =
  "lead_id, direction, from_number, to_number, body, sent_at";

/**
 * The patterns to try against a phone column: what was typed, plus its E.164 form when
 * it parsed as a number.
 *
 * KNOWN LIMIT: `leads.mobile` is free text ("07…", "+44 7…", spaced), so neither pattern
 * matches a stored number spelled differently from the query — searching "+447911123456"
 * will not find "07911 123456". WhatsApp is the reliable phone index (Twilio stores
 * E.164), which is one more reason that source is searched separately rather than
 * treated as a duplicate of leads.
 */
function phonePatterns(parsed: ParsedSearchQuery): string[] {
  return parsed.e164 ? [parsed.like, `%${parsed.e164}%`] : [parsed.like];
}

/** Newest-first, by whichever timestamp the row carries. */
function byNewest<
  T extends { created_at?: string | null; sent_at?: string | null },
>(a: T, b: T): number {
  const left = a.created_at ?? a.sent_at ?? "";
  const right = b.created_at ?? b.sent_at ?? "";
  return right.localeCompare(left);
}

/** Merge the per-column result sets, drop duplicates by id, newest first, then cap. */
function mergeById<T extends { id: string; created_at: string | null }>(
  sets: T[][],
  limit: number,
): T[] {
  const seen = new Map<string, T>();
  for (const set of sets) {
    for (const row of set) {
      if (!seen.has(row.id)) seen.set(row.id, row);
    }
  }
  return [...seen.values()].sort(byNewest).slice(0, limit);
}

async function ilikeRows<T>(
  table: string,
  select: string,
  column: string,
  pattern: string,
  orderBy: string,
  limit: number,
): Promise<T[]> {
  let query = getAdminSupabase()
    .from(table)
    .select(select)
    .ilike(column, pattern);
  if (table === "leads") query = query.eq("is_test", false);
  const { data, error } = await query
    .order(orderBy, { ascending: false })
    .limit(limit);
  if (error) {
    throw new Error(`admin search ${table}.${column} failed: ${error.message}`);
  }
  return (data ?? []) as unknown as T[];
}

/**
 * Leads matching the term by name, email or mobile — plus an exact id hit, so pasting a
 * lead id from a log or a URL lands on that lead. The id hit is merged first, because an
 * exact match is more specific than anything the newest-first ordering could offer.
 */
export async function searchLeads(
  parsed: ParsedSearchQuery,
): Promise<LeadHit[]> {
  const queries: Promise<LeadHit[]>[] = [
    ilikeRows<LeadHit>(
      "leads",
      LEAD_SELECT,
      "name",
      parsed.like,
      "created_at",
      LEAD_HIT_LIMIT,
    ),
    ilikeRows<LeadHit>(
      "leads",
      LEAD_SELECT,
      "email",
      parsed.like,
      "created_at",
      LEAD_HIT_LIMIT,
    ),
    ...phonePatterns(parsed).map((pattern) =>
      ilikeRows<LeadHit>(
        "leads",
        LEAD_SELECT,
        "mobile",
        pattern,
        "created_at",
        LEAD_HIT_LIMIT,
      ),
    ),
  ];

  if (parsed.uuid) {
    queries.unshift(
      (async () => {
        const { data, error } = await getAdminSupabase()
          .from("leads")
          .select(LEAD_SELECT)
          .eq("id", parsed.uuid as string)
          .eq("is_test", false)
          .maybeSingle();
        if (error) {
          throw new Error(`admin search leads.id failed: ${error.message}`);
        }
        return data ? [data as unknown as LeadHit] : [];
      })(),
    );
  }

  return mergeById(await Promise.all(queries), LEAD_HIT_LIMIT);
}

/** Contact-form enquiries matching by name, email or phone. */
export async function searchEnquiries(
  parsed: ParsedSearchQuery,
): Promise<EnquiryHit[]> {
  const sets = await Promise.all([
    ilikeRows<EnquiryHit>(
      "contact_enquiries",
      ENQUIRY_SELECT,
      "name",
      parsed.like,
      "created_at",
      ENQUIRY_HIT_LIMIT,
    ),
    ilikeRows<EnquiryHit>(
      "contact_enquiries",
      ENQUIRY_SELECT,
      "email",
      parsed.like,
      "created_at",
      ENQUIRY_HIT_LIMIT,
    ),
    ...phonePatterns(parsed).map((pattern) =>
      ilikeRows<EnquiryHit>(
        "contact_enquiries",
        ENQUIRY_SELECT,
        "phone",
        pattern,
        "created_at",
        ENQUIRY_HIT_LIMIT,
      ),
    ),
  ]);
  return mergeById(sets, ENQUIRY_HIT_LIMIT);
}

interface MessageRow {
  lead_id: string | null;
  direction: "inbound" | "outbound";
  from_number: string | null;
  to_number: string | null;
  body: string | null;
  sent_at: string | null;
}

/**
 * WhatsApp contacts whose number matches the term.
 *
 * Each query pins the direction to the column that holds the CUSTOMER's number —
 * inbound.from_number, outbound.to_number — which is the same rule customerNumber()
 * encodes. Matching both columns regardless of direction would be worse than useless:
 * our own Twilio sender appears as `from_number` on every outbound row, so searching it
 * would return the entire inbox as one undifferentiated pile of "matches".
 *
 * The distinctive value of this source is a number with NO lead row — an inbound message
 * from someone who never completed a calculation is invisible to every other search.
 */
export async function searchConversations(
  parsed: ParsedSearchQuery,
): Promise<ConversationHit[]> {
  const patterns = phonePatterns(parsed);
  const sides: { direction: "inbound" | "outbound"; column: string }[] = [
    { direction: "inbound", column: "from_number" },
    { direction: "outbound", column: "to_number" },
  ];

  const sets = await Promise.all(
    sides.flatMap(({ direction, column }) =>
      patterns.map(async (pattern) => {
        const { data, error } = await getAdminSupabase()
          .from("whatsapp_messages")
          .select(MESSAGE_SELECT)
          .eq("direction", direction)
          .ilike(column, pattern)
          .order("sent_at", { ascending: false })
          .limit(CONVERSATION_SCAN_CAP);
        if (error) {
          throw new Error(
            `admin search whatsapp_messages.${column} failed: ${error.message}`,
          );
        }
        return (data ?? []) as unknown as MessageRow[];
      }),
    ),
  );

  // Newest row per contact wins, so the preview matches what the inbox would show.
  const rows = sets.flat().sort(byNewest);
  const contacts = new Map<string, ConversationHit>();
  for (const row of rows) {
    const contact = customerNumber(
      row.direction,
      row.from_number,
      row.to_number,
    );
    // Unparseable numbers are skipped rather than shown: the palette's whole payload
    // here is a `?c=` link, and a number the inbox can't key on would be a dead row.
    if (!contact || contacts.has(contact)) continue;
    contacts.set(contact, {
      contact,
      leadId: row.lead_id,
      lastBody: row.body,
      lastAt: row.sent_at,
    });
    if (contacts.size >= CONVERSATION_HIT_LIMIT) break;
  }
  return [...contacts.values()];
}

/** All three sources, in parallel. */
export async function searchEverything(
  parsed: ParsedSearchQuery,
): Promise<SearchResults> {
  const [leads, enquiries, conversations] = await Promise.all([
    searchLeads(parsed),
    searchEnquiries(parsed),
    searchConversations(parsed),
  ]);
  return { leads, enquiries, conversations };
}
