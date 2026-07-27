/**
 * Lead-detail aggregator (server-only): joins a lead to everything hanging off it
 * — CIS documents, bank-statement batches, payments, declarations, analytics
 * events, and WhatsApp/SMS messages — all via the service-role client.
 *
 * PII rule: the cis_documents bytea columns (utr_encrypted / ni_encrypted) are
 * read ONLY to compute a boolean "provided?" and then discarded. The ciphertext
 * never leaves this function and is never decrypted or returned.
 */

import "server-only";
import { fetchById, fetchWhere, getAdminSupabase } from "@/lib/admin/data";
import { listCisFiles, type StoredFile } from "@/lib/admin/files";
import { type LeadNote, listLeadNotes } from "@/lib/admin/lead-workflow";
import { contactOf, isWindowOpen, type WaMessage } from "@/lib/whatsapp/thread";

export interface CisDocSummary {
  id: string;
  uploadToken: string;
  tokenExpiresAt: string | null;
  submittedAt: string | null;
  consentAt: string | null;
  createdAt: string | null;
  /** Whether encrypted PII is present — never the value itself. */
  utrProvided: boolean;
  niProvided: boolean;
  files: StoredFile[];
}

export interface BankFile {
  name?: string;
  type?: string;
  size?: number;
  path?: string;
}

export interface LeadDetail {
  lead: Record<string, unknown>;
  cisDocuments: CisDocSummary[];
  bankStatements: Record<string, unknown>[];
  payments: Record<string, unknown>[];
  declarations: Record<string, unknown>[];
  events: Record<string, unknown>[];
  messages: Record<string, unknown>[];
  /** Workflow timeline: human notes + status-change entries, newest first. */
  notes: LeadNote[];
  /** WhatsApp reply target (customer number on the latest message) + 24h window. */
  waContact: string | null;
  waWindowOpen: boolean;
}

export async function getLeadDetail(id: string): Promise<LeadDetail | null> {
  const lead = await fetchById("leads", id, "*");
  if (!lead) return null;

  const svc = getAdminSupabase();

  // CIS docs: pull the bytea only to derive presence booleans (see file header).
  const { data: cisRaw } = await svc
    .from("cis_documents")
    .select(
      "id, upload_token, token_expires_at, submitted_at, consent_at, created_at, utr_encrypted, ni_encrypted",
    )
    .eq("lead_id", id)
    .order("created_at", { ascending: false });

  const cisDocuments: CisDocSummary[] = await Promise.all(
    ((cisRaw ?? []) as Record<string, unknown>[]).map(async (d) => ({
      id: String(d.id),
      uploadToken: String(d.upload_token),
      tokenExpiresAt: (d.token_expires_at as string) ?? null,
      submittedAt: (d.submitted_at as string) ?? null,
      consentAt: (d.consent_at as string) ?? null,
      createdAt: (d.created_at as string) ?? null,
      utrProvided: d.utr_encrypted != null,
      niProvided: d.ni_encrypted != null,
      files: await listCisFiles(id, String(d.upload_token)),
    })),
  );

  const [bankStatements, payments, declarations, events, messages, notes] =
    await Promise.all([
      fetchWhere("bank_statement_uploads", "lead_id", id, {
        orderBy: "uploaded_at",
      }),
      fetchWhere("payments", "lead_id", id),
      fetchWhere("return_declarations", "lead_id", id),
      fetchWhere("events", "lead_id", id),
      fetchWhere("whatsapp_messages", "lead_id", id, {
        orderBy: "sent_at",
        ascending: true,
      }),
      listLeadNotes(id),
    ]);

  // WhatsApp reply target + window, derived here (not in the page render).
  const wa = messages as unknown as WaMessage[];
  const waContact = wa.length ? contactOf(wa[wa.length - 1]) : null;
  const waWindowOpen = isWindowOpen(wa, Date.now());

  return {
    lead,
    cisDocuments,
    bankStatements,
    payments,
    declarations,
    events,
    messages,
    notes,
    waContact,
    waWindowOpen,
  };
}
