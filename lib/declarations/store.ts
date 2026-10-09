/**
 * Pre-submit declaration persistence.
 *
 * Everything that captures a return declaration goes through `DeclarationStore`. Use
 * `getDeclarationStore()` (server-side) to get the right implementation: a
 * Supabase-backed store when the environment is configured, otherwise the in-memory
 * stub (local dev / tests). Call sites never branch on the implementation — this
 * mirrors lib/leads/store.ts exactly.
 *
 * A declaration is the evidence, for HMRC / Aaron, that the subbie explicitly
 * confirmed every required statement before submitting. All statements must be true
 * or the save is rejected (the same "all-or-nothing" gate the client enforces).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DECLARATION_STATEMENT_IDS,
  DECLARATION_VERSION,
  type DeclarationStatementId,
} from "@/config/declaration";
import { getServiceSupabase } from "@/lib/supabase/server";

/** Which statements the user confirmed, keyed by statement id. All must be true. */
export type DeclarationConfirmations = Record<DeclarationStatementId, boolean>;

export interface Declaration {
  revisionId?: string;
  figureDigest?: string;
  /** Each required statement, confirmed (true) by the user. */
  confirmations: DeclarationConfirmations;
  /** Version of the statement wording shown (config/declaration.ts). */
  declarationVersion: string;
  /**
   * ISO-8601 timestamp of the moment the declaration was accepted (form submission
   * time, server-stamped). This is the evidence timestamp — mirrors leads.consentAt.
   */
  declaredAt: string;
  /** Captured lead this declaration belongs to, when known. Optional. */
  leadId?: string;
  /** Trade product context, e.g. "plumber". Optional. */
  product?: string;
  /** Where the declaration originated — the flow/page. Optional. */
  source?: string;
}

/** Result of a save attempt. */
export interface SaveDeclarationResult {
  ok: boolean;
  id?: string;
  error?: string;
}

export interface DeclarationStore {
  currentForRevision(
    draftId: string,
    digest: string,
  ): Promise<{ id: string; leadId: string } | null | "unavailable">;
  save(declaration: Declaration): Promise<SaveDeclarationResult>;
  /** Payment requires saved evidence for this lead and the current wording. */
  hasCurrentForLead(leadId: string): Promise<boolean>;
}

/** True only if EVERY required statement was confirmed. The authoritative gate. */
export function allStatementsConfirmed(c: DeclarationConfirmations): boolean {
  return DECLARATION_STATEMENT_IDS.every((id) => c[id] === true);
}

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance — fine for
 * local dev and wiring up the UI; replaced by Supabase when configured.
 */
class MemoryDeclarationStore implements DeclarationStore {
  private declarations: (Declaration & { id: string })[] = [];
  private seq = 0;

  async currentForRevision(
    draftId: string,
    digest: string,
  ): Promise<{ id: string; leadId: string } | null> {
    for (let i = this.declarations.length - 1; i >= 0; i--) {
      const d = this.declarations[i];
      if (
        d.revisionId === draftId &&
        d.figureDigest === digest &&
        d.leadId &&
        d.declarationVersion === DECLARATION_VERSION &&
        allStatementsConfirmed(d.confirmations)
      ) {
        return { id: d.id, leadId: d.leadId };
      }
    }
    return null;
  }

  async hasCurrentForLead(leadId: string): Promise<boolean> {
    return this.declarations.some(
      (declaration) =>
        declaration.leadId === leadId &&
        declaration.declarationVersion === DECLARATION_VERSION &&
        allStatementsConfirmed(declaration.confirmations),
    );
  }

  async save(declaration: Declaration): Promise<SaveDeclarationResult> {
    if (!allStatementsConfirmed(declaration.confirmations)) {
      return { ok: false, error: "All statements must be confirmed." };
    }
    const id = `decl_${++this.seq}`;
    this.declarations.push({ ...declaration, id });
    // Visible in dev so we can confirm the flow without a DB.
    // eslint-disable-next-line no-console
    console.info("[declarations] saved (stub, not persisted)", {
      id,
      ...declaration,
    });
    return { ok: true, id };
  }

  /** Test/dev helper — not part of the DeclarationStore interface. */
  all(): readonly (Declaration & { id: string })[] {
    return this.declarations;
  }
}

export const memoryDeclarationStore: DeclarationStore =
  new MemoryDeclarationStore();

/**
 * Supabase-backed store. Inserts into the `return_declarations` table using the
 * service-role client (RLS-bypassing), so it must only run server-side.
 */
export class SupabaseDeclarationStore implements DeclarationStore {
  constructor(private readonly client: SupabaseClient) {}

  async currentForRevision(
    draftId: string,
    digest: string,
  ): Promise<{ id: string; leadId: string } | null | "unavailable"> {
    const { data, error } = await this.client
      .from("return_declarations")
      .select("id, lead_id")
      .eq("revision_id", draftId)
      .eq("figure_digest", digest)
      .eq("declaration_version", DECLARATION_VERSION)
      .eq("confirm_accurate", true)
      .eq("confirm_personally_responsible", true)
      .eq("confirm_checked_income_expenses", true)
      .eq("confirm_nothing_omitted", true)
      .order("declared_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return error
      ? "unavailable"
      : data
        ? { id: String(data.id), leadId: String(data.lead_id) }
        : null;
  }

  async hasCurrentForLead(leadId: string): Promise<boolean> {
    // Verify persisted consent, never a client boolean. An unavailable store
    // stays closed so Stripe cannot start while evidence cannot be checked.
    try {
      const { data, error } = await this.client
        .from("return_declarations")
        .select("id")
        .eq("lead_id", leadId)
        .eq("declaration_version", DECLARATION_VERSION)
        .eq("confirm_accurate", true)
        .eq("confirm_personally_responsible", true)
        .eq("confirm_checked_income_expenses", true)
        .eq("confirm_nothing_omitted", true)
        .limit(1)
        .maybeSingle();
      return !error && data !== null;
    } catch {
      return false;
    }
  }

  async save(declaration: Declaration): Promise<SaveDeclarationResult> {
    if (!allStatementsConfirmed(declaration.confirmations)) {
      return { ok: false, error: "All statements must be confirmed." };
    }

    const { confirmations } = declaration;
    const { data, error } = await this.client
      .from("return_declarations")
      .insert({
        lead_id: declaration.leadId ?? null,
        product: declaration.product ?? null,
        source: declaration.source ?? null,
        confirm_accurate: confirmations.accurate,
        confirm_personally_responsible: confirmations.personally_responsible,
        confirm_checked_income_expenses: confirmations.checked_income_expenses,
        confirm_nothing_omitted: confirmations.nothing_omitted,
        declaration_version: declaration.declarationVersion,
        declared_at: declaration.declaredAt,
        ...(declaration.revisionId
          ? {
              revision_id: declaration.revisionId,
              figure_digest: declaration.figureDigest,
            }
          : {}),
      })
      .select("id")
      .single();

    if (error) {
      console.error("[declarations] supabase insert failed", error.message);
      return {
        ok: false,
        error: "Could not save your confirmation. Please try again.",
      };
    }

    return { ok: true, id: String(data.id) };
  }
}

/**
 * Return the active declaration store for the current environment (server-side only).
 * Supabase when configured; the in-memory stub otherwise (so local dev and tests work
 * with no database).
 */
export function getDeclarationStore(): DeclarationStore {
  const client = getServiceSupabase();
  return client ? new SupabaseDeclarationStore(client) : memoryDeclarationStore;
}
