import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ADMIN_ROLE } from "@/config/admin";
import { isTaxYearOption } from "@/config/tax-rates";
import {
  MAX_BANK_STATEMENT_FILES,
  MAX_CARD_STATEMENT_FILES,
  MAX_STATEMENT_FILES,
} from "@/config/uploads";
import type { Profile } from "@/lib/admin/session";
import { prepareUniqueFiles } from "@/lib/uploads/duplicates";
import {
  sanitizeFilename,
  type UploadFile,
  validateCombinedTotalSize,
  validateStatementFiles,
} from "@/lib/uploads/files";

export type TestDocumentType = "bank" | "credit_card" | "cis";
export type TestUploadFile = UploadFile & { documentType: TestDocumentType };

export class TestCaseError extends Error {
  constructor(
    public readonly code:
      | "forbidden"
      | "invalid"
      | "not_found"
      | "conflict"
      | "unavailable"
      | "partial",
  ) {
    super(code);
  }
}

function requireActor(actor: Profile) {
  if (actor.role !== ADMIN_ROLE) throw new TestCaseError("forbidden");
}

export async function createTestCase(
  client: SupabaseClient,
  input: { name: string; taxYear: string; actor: Profile },
) {
  requireActor(input.actor);
  const name = input.name.trim();
  if (name.length < 3 || name.length > 80 || !isTaxYearOption(input.taxYear))
    throw new TestCaseError("invalid");
  const id = crypto.randomUUID();
  const { data, error } = await client
    .from("leads")
    .insert({
      id,
      product: "other",
      source: "admin_test",
      name,
      email: `ai-test-${id}@example.invalid`,
      mobile: `test-${id}`,
      consent: false,
      consent_method: "admin_test",
      tax_year: input.taxYear,
      is_test: true,
    })
    .select("id,name,tax_year,created_at,is_test")
    .single();
  if (error || !data || data.is_test !== true)
    throw new TestCaseError("unavailable");
  return {
    id: data.id as string,
    name: data.name as string,
    taxYear: data.tax_year as string,
    createdAt: data.created_at as string,
  };
}

export async function listTestCases(
  client: SupabaseClient,
  actor: Profile,
  page: { offset: number; limit: number } = { offset: 0, limit: 50 },
) {
  requireActor(actor);
  if (
    !Number.isSafeInteger(page.offset) ||
    page.offset < 0 ||
    !Number.isSafeInteger(page.limit) ||
    page.limit < 1 ||
    page.limit > 100
  )
    throw new TestCaseError("invalid");
  const { data, error, count } = await client
    .from("leads")
    .select("id,name,tax_year,created_at,test_deletion_started_at", {
      count: "exact",
    })
    .eq("is_test", true)
    .order("created_at", { ascending: false })
    .range(page.offset, page.offset + page.limit - 1);
  if (error || !data || count === null) throw new TestCaseError("unavailable");
  const ids = data.map((row) => row.id as string);
  if (!ids.length) return { total: count, cases: [] };
  const [documents, runs] = await Promise.all([
    client
      .from("documents")
      .select("lead_id")
      .in("lead_id", ids)
      .is("removed_at", null),
    client
      .from("ai_test_runs")
      .select("test_lead_id,status,prompt_version_ids,created_at")
      .in("test_lead_id", ids)
      .order("created_at", { ascending: false }),
  ]);
  if (documents.error || runs.error) throw new TestCaseError("unavailable");
  const fileCounts = new Map<string, number>();
  for (const document of documents.data ?? [])
    fileCounts.set(
      document.lead_id,
      (fileCounts.get(document.lead_id) ?? 0) + 1,
    );
  const latestRuns = new Map<
    string,
    { status: string; prompt_version_ids: Record<string, string> }
  >();
  for (const run of runs.data ?? [])
    if (!latestRuns.has(run.test_lead_id))
      latestRuns.set(run.test_lead_id, run);
  return {
    total: count,
    cases: data.map((row) => ({
      id: row.id as string,
      name: row.name as string,
      taxYear: row.tax_year as string,
      createdAt: row.created_at as string,
      deletionStartedAt: row.test_deletion_started_at as string | null,
      documentCount: fileCounts.get(row.id) ?? 0,
      latestRunStatus: latestRuns.get(row.id)?.status ?? null,
      latestPromptVersionIds:
        latestRuns.get(row.id)?.prompt_version_ids ?? null,
    })),
  };
}

/** Case-owned inventory and run index; no customer case may be selected. */
export async function loadTestCase(
  client: SupabaseClient,
  caseId: string,
  actor: Profile,
) {
  requireActor(actor);
  await requireTestCase(client, caseId, true);
  const [lead, documents, runs] = await Promise.all([
    client
      .from("leads")
      .select("id,name,tax_year,created_at,test_deletion_started_at")
      .eq("id", caseId)
      .single(),
    client
      .from("documents")
      .select(
        "id,batch_id,document_type,file_index,name,sha256,size_bytes,uploaded_at",
      )
      .eq("lead_id", caseId)
      .is("removed_at", null)
      .order("uploaded_at", { ascending: true })
      .order("batch_id", { ascending: true })
      .order("file_index", { ascending: true }),
    client
      .from("ai_test_runs")
      .select(
        "id,status,created_at,finished_at,prompt_version_ids,manifest,note",
      )
      .eq("test_lead_id", caseId)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  if (lead.error || documents.error || runs.error || !lead.data)
    throw new TestCaseError("unavailable");
  return {
    testCase: {
      id: lead.data.id,
      name: lead.data.name,
      taxYear: lead.data.tax_year,
      createdAt: lead.data.created_at,
      deletionStartedAt: lead.data.test_deletion_started_at as string | null,
    },
    documents: (documents.data ?? []).map((row) => ({
      id: row.id as string,
      batchId: row.batch_id as string,
      type: row.document_type as TestDocumentType,
      index: row.file_index as number,
      name: row.name as string,
      sha256: row.sha256 as string | null,
      sizeBytes: row.size_bytes as number | null,
      uploadedAt: row.uploaded_at as string,
    })),
    runs: (runs.data ?? []).map((row) => ({
      id: row.id as string,
      status: row.status as string,
      createdAt: row.created_at as string,
      finishedAt: row.finished_at as string | null,
      promptVersionIds: row.prompt_version_ids as Record<string, string>,
      documentIds: (row.manifest as { documentId: string }[]).map(
        (file) => file.documentId,
      ),
      note: row.note as string | null,
    })),
  };
}

async function requireTestCase(
  client: SupabaseClient,
  caseId: string,
  allowDeleting = false,
) {
  const { data, error } = await client
    .from("leads")
    .select("id,is_test,test_deletion_started_at")
    .eq("id", caseId)
    .maybeSingle();
  if (error) throw new TestCaseError("unavailable");
  if (data?.is_test !== true) throw new TestCaseError("not_found");
  if (!allowDeleting && data.test_deletion_started_at)
    throw new TestCaseError("conflict");
}

function validateFiles(files: readonly TestUploadFile[]): void {
  if (!files.length) throw new TestCaseError("invalid");
  if (
    files.some(
      (file) => !["bank", "credit_card", "cis"].includes(file.documentType),
    )
  )
    throw new TestCaseError("invalid");
  for (const [kind, limit] of [
    ["bank", MAX_BANK_STATEMENT_FILES],
    ["credit_card", MAX_CARD_STATEMENT_FILES],
    ["cis", MAX_STATEMENT_FILES],
  ] as const) {
    const selected = files.filter((file) => file.documentType === kind);
    if (selected.length && validateStatementFiles(selected, limit))
      throw new TestCaseError("invalid");
  }
  if (
    validateCombinedTotalSize(files) ||
    files.some(
      (file) =>
        file.size !== file.bytes.byteLength ||
        file.size === 0 ||
        file.bytes[0] !== 0x25 ||
        file.bytes[1] !== 0x50 ||
        file.bytes[2] !== 0x44 ||
        file.bytes[3] !== 0x46 ||
        file.bytes[4] !== 0x2d,
    )
  )
    throw new TestCaseError("invalid");
}

/** Staff upload distinct bytes into test/ paths. No token, consent or pipeline kickoff. */
export async function uploadTestDocuments(
  client: SupabaseClient,
  input: { caseId: string; files: TestUploadFile[]; actor: Profile },
) {
  requireActor(input.actor);
  await requireTestCase(client, input.caseId);
  validateFiles(input.files);
  const token = crypto.randomUUID();
  const claimed = await client.rpc("claim_admin_ai_test_upload", {
    p_case_id: input.caseId,
    p_token: token,
  });
  if (claimed.error) throw new TestCaseError("unavailable");
  if (claimed.data !== true) throw new TestCaseError("conflict");
  try {
    return await uploadClaimedTestDocuments(client, input, token);
  } finally {
    try {
      await client.rpc("release_admin_ai_test_upload", {
        p_case_id: input.caseId,
        p_token: token,
      });
    } catch {
      /* A failed release remains locked until the bounded lease expires. */
    }
  }
}

async function uploadClaimedTestDocuments(
  client: SupabaseClient,
  input: { caseId: string; files: TestUploadFile[]; actor: Profile },
  token: string,
) {
  const unique = await prepareUniqueFiles(client, input.caseId, input.files);
  if (!unique.ok) throw new TestCaseError("unavailable");
  const committed: { batchId: string; documentIds: string[] }[] = [];
  for (const bucket of ["bank-statements", "cis-statements"] as const) {
    const files = unique.files.filter((file) =>
      bucket === "cis-statements"
        ? file.documentType === "cis"
        : file.documentType !== "cis",
    );
    if (!files.length) continue;
    const batchId = crypto.randomUUID();
    const staged: string[] = [];
    let commitSucceeded = false;
    try {
      const metadata = [];
      for (const file of files) {
        const path = `test/${input.caseId}/${batchId}/${crypto.randomUUID()}-${sanitizeFilename(file.name)}`;
        const { error } = await client.storage
          .from(bucket)
          .upload(path, file.bytes, {
            contentType: file.type,
            upsert: false,
          });
        if (error) throw new TestCaseError("unavailable");
        staged.push(path);
        metadata.push({
          name: sanitizeFilename(file.name),
          path,
          type: file.type,
          size: file.size,
          sha256: file.sha256,
          ...(bucket === "bank-statements"
            ? { sourceType: file.documentType }
            : {}),
        });
      }
      const { data, error } = await client.rpc(
        "commit_leased_admin_test_document_upload",
        {
          p_lead_id: input.caseId,
          p_token: token,
          p_bucket: bucket,
          p_batch_id: batchId,
          p_files: metadata,
        },
      );
      if (
        error ||
        !data ||
        typeof data.acceptedCount !== "number" ||
        !Array.isArray(data.acceptedPaths)
      )
        throw new TestCaseError("unavailable");
      commitSucceeded = true;
      const accepted = new Set(data.acceptedPaths as string[]);
      const rejected = staged.filter((path) => !accepted.has(path));
      if (rejected.length) {
        const { error: cleanupError } = await client.storage
          .from(bucket)
          .remove(rejected);
        if (cleanupError) throw new TestCaseError("partial");
      }
      const { data: documents, error: readError } = await client
        .from("documents")
        .select("id,storage_path")
        .eq("lead_id", input.caseId)
        .eq("batch_id", batchId);
      if (readError || !documents || documents.length !== data.acceptedCount)
        throw new TestCaseError("partial");
      committed.push({
        batchId,
        documentIds: documents.map((row) => row.id as string),
      });
    } catch (error) {
      // A committed bucket is reported as partial; storage cleanup only touches
      // objects that did not become canonical documents.
      let cleanupFailed = false;
      if (!commitSucceeded && staged.length) {
        try {
          const cleanup = await client.storage.from(bucket).remove(staged);
          cleanupFailed = Boolean(cleanup.error);
        } catch {
          cleanupFailed = true;
        }
      }
      throw error instanceof TestCaseError
        ? new TestCaseError(
            committed.length || commitSucceeded || cleanupFailed
              ? "partial"
              : error.code,
          )
        : new TestCaseError(
            committed.length || cleanupFailed ? "partial" : "unavailable",
          );
    }
  }
  return { batches: committed, duplicates: unique.duplicates };
}
