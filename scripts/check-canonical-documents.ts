/** Read-only parity gate for the document-schema cutover. Never prints credentials or file paths. */
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

type LegacyFile = { path: string; sourceType?: string };
type LegacyCis = {
  id: string;
  lead_id: string | null;
  identity_claimed: boolean;
  upload_token?: string;
  statements_received_at: string | null;
  consent_at: string | null;
  token_expires_at?: string | null;
  revoked_at?: string | null;
  encrypted_identity_fields: string[];
  files: LegacyFile[];
};
type LegacyBatch = {
  id: string;
  lead_id: string | null;
  bank_account_id: string | null;
  card_account_id: string | null;
  superseded_at: string | null;
  files: LegacyFile[];
  consent?: boolean | null;
  consent_at?: string | null;
};
type LegacyAttempt = {
  id: string;
  file_path: string;
  source_type?: string | null;
  outcome: string;
  recon_code?: string | null;
};
type Link = Omit<LegacyCis, "files">;
type Batch = {
  id: string;
  lead_id: string | null;
  upload_link_id: string | null;
  intake_kind: string;
  bank_account_id: string | null;
  card_account_id: string | null;
  consent_at: string | null;
  superseded_at: string | null;
  consent?: boolean | null;
};
type Document = {
  id: string;
  lead_id: string | null;
  batch_id: string;
  document_type: string;
  file_index: number;
  storage_bucket: string;
  storage_path: string;
  removed_at: string | null;
};
type Attempt = {
  id: string;
  document_id: string;
  document_type: string;
  outcome: string;
  recon_code?: string | null;
};
type MigrationMap = {
  source_table: string;
  source_id: string;
  canonical_id: string;
};
type Issue = {
  source_table: string;
  source_id: string;
  file_index: number;
  reason: string;
};

export interface CanonicalSnapshot {
  legacyCis: LegacyCis[];
  legacyBatches: LegacyBatch[];
  legacyBankAttempts: LegacyAttempt[];
  legacyCisAttempts: LegacyAttempt[];
  links: Link[];
  batches: Batch[];
  documents: Document[];
  attempts: Attempt[];
  migrationMap: MigrationMap[];
  issues: Issue[];
  databaseCheck: { ok: boolean; mismatches: unknown[] };
}

export interface CanonicalMismatch {
  category: string;
  sourceId: string;
  fileIndex?: number;
}
export interface CanonicalReport {
  ok: boolean;
  counts: Record<string, number>;
  mismatches: CanonicalMismatch[];
}

const sameInstant = (a: string | null, b: string | null) =>
  a === b || (a !== null && b !== null && Date.parse(a) === Date.parse(b));
const collisionId = (source: string, id: string) => {
  const hash = createHash("md5").update(`${source}:${id}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20)}`;
};

/** Compare metadata in memory. Paths are used as keys but never included in the report. */
export function compareCanonicalSnapshot(
  snapshot: CanonicalSnapshot,
): CanonicalReport {
  const mismatches: CanonicalMismatch[] = [];
  const add = (category: string, sourceId: string, fileIndex?: number) =>
    mismatches.push(
      fileIndex === undefined
        ? { category, sourceId }
        : { category, sourceId, fileIndex },
    );
  const links = new Map(snapshot.links.map((row) => [row.id, row]));
  const batches = new Map(snapshot.batches.map((row) => [row.id, row]));
  const docs = new Map(
    snapshot.documents.map((row) => [
      `${row.storage_bucket}:${row.storage_path}`,
      row,
    ]),
  );
  const attempts = new Map(snapshot.attempts.map((row) => [row.id, row]));
  const mapped = new Map(
    snapshot.migrationMap.map((row) => [
      `${row.source_table}:${row.source_id}`,
      row.canonical_id,
    ]),
  );

  for (const issue of snapshot.issues)
    add("unresolved_issue", issue.source_id, issue.file_index);
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  for (const raw of snapshot.databaseCheck.mismatches) {
    const parts = typeof raw === "string" ? raw.split(":") : [];
    add(
      parts[0] && /^[a-z_]+$/.test(parts[0])
        ? parts[0]
        : "database_check_failure",
      parts[1] && uuid.test(parts[1]) ? parts[1] : "inventory",
    );
  }
  if (
    !snapshot.databaseCheck.ok &&
    snapshot.databaseCheck.mismatches.length === 0
  )
    add("database_check_failure", "inventory");

  for (const source of snapshot.legacyCis) {
    const link = links.get(source.id);
    if (!link || link.lead_id !== source.lead_id) {
      add("missing_upload_link", source.id);
      continue;
    }
    if (
      link.identity_claimed !== source.identity_claimed ||
      link.upload_token !== source.upload_token ||
      link.encrypted_identity_fields.join(",") !==
        source.encrypted_identity_fields.join(",")
    )
      add("identity_mismatch", source.id);
    if (
      (source.revoked_at !== undefined &&
        !sameInstant(link.revoked_at ?? null, source.revoked_at ?? null)) ||
      (source.token_expires_at !== undefined &&
        !sameInstant(
          link.token_expires_at ?? null,
          source.token_expires_at ?? null,
        ))
    )
      add("link_state_mismatch", source.id);
    if (
      !sameInstant(
        link.statements_received_at,
        source.statements_received_at,
      ) ||
      !sameInstant(link.consent_at, source.consent_at)
    )
      add("receipt_or_consent_mismatch", source.id);
    const batchId = mapped.get(`cis_documents:${source.id}`) ?? source.id;
    for (const [index, file] of source.files.entries()) {
      const doc = docs.get(`cis-statements:${file.path}`);
      const batch = doc ? batches.get(doc.batch_id) : null;
      if (
        !doc ||
        doc.removed_at ||
        !batch ||
        batch.upload_link_id !== source.id ||
        (doc.batch_id !== batchId && batch.intake_kind !== "cis") ||
        doc.document_type !== "cis" ||
        doc.file_index !== index
      )
        add("cis_file_mismatch", source.id, index);
    }
  }
  for (const source of snapshot.legacyBatches) {
    const batchId =
      mapped.get(`bank_statement_uploads:${source.id}`) ?? source.id;
    const batch = batches.get(batchId);
    if (
      !batch ||
      batch.intake_kind !== "statement" ||
      batch.lead_id !== source.lead_id
    ) {
      add("missing_statement_batch", source.id);
      continue;
    }
    if (
      batch.bank_account_id !== source.bank_account_id ||
      batch.card_account_id !== source.card_account_id
    )
      add("account_link_mismatch", source.id);
    if (
      (source.consent !== undefined && batch.consent !== source.consent) ||
      (source.consent_at !== undefined &&
        !sameInstant(batch.consent_at, source.consent_at ?? null))
    )
      add("consent_mismatch", source.id);
    if (source.superseded_at) continue;
    for (const [index, file] of source.files.entries()) {
      const doc = docs.get(`bank-statements:${file.path}`);
      if (
        !doc ||
        doc.removed_at ||
        doc.batch_id !== batchId ||
        doc.document_type !== (file.sourceType ?? "bank") ||
        doc.file_index !== index
      )
        add("statement_file_mismatch", source.id, index);
    }
  }
  for (const document of snapshot.documents) {
    const batch = batches.get(document.batch_id);
    if (!batch || batch.lead_id !== document.lead_id)
      add("orphan_document", document.id);
    if (
      (document.document_type === "cis") !==
      (document.storage_bucket === "cis-statements")
    )
      add("type_bucket_mismatch", document.id);
  }
  for (const [sourceTable, rows, bucket] of [
    ["parsed_statements", snapshot.legacyBankAttempts, "bank-statements"],
    ["parsed_cis_statements", snapshot.legacyCisAttempts, "cis-statements"],
  ] as const) {
    for (const source of rows) {
      const doc = docs.get(`${bucket}:${source.file_path}`);
      if (!doc) {
        add("unmapped_parse_attempt", source.id);
        continue;
      }
      const attempt =
        attempts.get(source.id) ??
        attempts.get(collisionId(sourceTable, source.id));
      if (
        !attempt ||
        attempt.document_id !== doc.id ||
        attempt.outcome !== source.outcome ||
        attempt.document_type !==
          (sourceTable === "parsed_cis_statements"
            ? "cis"
            : (source.source_type ?? "bank")) ||
        (attempt.recon_code ?? null) !== (source.recon_code ?? null)
      )
        add("parse_attempt_mismatch", source.id);
    }
  }
  const counts = {
    legacyLinks: snapshot.legacyCis.length,
    links: snapshot.links.length,
    legacyBatches: snapshot.legacyBatches.length,
    batches: snapshot.batches.length,
    documents: snapshot.documents.length,
    attempts: snapshot.attempts.length,
    unresolvedIssues: snapshot.issues.length,
  };
  return { ok: mismatches.length === 0, counts, mismatches };
}

async function allRows(
  client: SupabaseClient,
  table: string,
  columns: string,
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += 500) {
    const ordering = table.startsWith("document_migration_")
      ? "source_id"
      : "id";
    let query = client.from(table).select(columns).order(ordering);
    if (table.startsWith("document_migration_"))
      query = query.order("source_table");
    if (table === "document_migration_issues")
      query = query.order("file_index").order("reason");
    const { data, error } = await query.range(offset, offset + 499);
    if (error || !data) throw new Error(`Could not read ${table}`);
    rows.push(...(data as unknown as Record<string, unknown>[]));
    if (data.length < 500) return rows;
  }
}
const identityFields = (row: Record<string, unknown>) =>
  [
    "full_name_encrypted",
    "date_of_birth_encrypted",
    "address_encrypted",
    "postcode_encrypted",
    "phone_encrypted",
  ].filter((column) => row[column] != null);
const stripIdentity = (row: Record<string, unknown>) => ({
  id: row.id,
  lead_id: row.lead_id,
  upload_token: row.upload_token,
  identity_claimed: row.identity_claimed,
  statements_received_at: row.statements_received_at,
  consent_at: row.consent_at,
  token_expires_at: row.token_expires_at,
  revoked_at: row.revoked_at,
  files: row.files,
  encrypted_identity_fields: identityFields(row),
});

/** Fetches metadata only; every failure aborts the gate instead of becoming an empty table. */
export async function loadCanonicalSnapshot(
  client: SupabaseClient,
): Promise<CanonicalSnapshot> {
  const specs = [
    [
      "cis_documents",
      "id,lead_id,upload_token,identity_claimed,statements_received_at,consent_at,token_expires_at,revoked_at,files,full_name_encrypted,date_of_birth_encrypted,address_encrypted,postcode_encrypted,phone_encrypted",
    ],
    [
      "bank_statement_uploads",
      "id,lead_id,bank_account_id,card_account_id,superseded_at,consent,consent_at,files",
    ],
    ["parsed_statements", "id,file_path,source_type,outcome,recon_code"],
    ["parsed_cis_statements", "id,file_path,outcome,recon_code"],
    [
      "upload_links",
      "id,lead_id,upload_token,identity_claimed,statements_received_at,consent_at,token_expires_at,revoked_at,full_name_encrypted,date_of_birth_encrypted,address_encrypted,postcode_encrypted,phone_encrypted",
    ],
    [
      "document_batches",
      "id,lead_id,upload_link_id,intake_kind,bank_account_id,card_account_id,consent,consent_at,superseded_at",
    ],
    [
      "documents",
      "id,lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,removed_at",
    ],
    [
      "document_parse_attempts",
      "id,document_id,document_type,outcome,recon_code",
    ],
    ["document_migration_map", "source_table,source_id,canonical_id"],
    ["document_migration_issues", "source_table,source_id,file_index,reason"],
  ] as const;
  const results = await Promise.all(
    specs.map(
      async ([table, columns]) =>
        [table, await allRows(client, table, columns)] as const,
    ),
  );
  const byName = Object.fromEntries(results) as Record<
    string,
    Record<string, unknown>[]
  >;
  const { data: databaseCheck, error } = await client.rpc(
    "check_document_inventory",
  );
  if (
    error ||
    !databaseCheck ||
    typeof databaseCheck.ok !== "boolean" ||
    !Array.isArray(databaseCheck.mismatches)
  )
    throw new Error("Could not read document inventory check");
  return {
    legacyCis: byName.cis_documents.map(stripIdentity) as LegacyCis[],
    legacyBatches: byName.bank_statement_uploads as LegacyBatch[],
    legacyBankAttempts: byName.parsed_statements as LegacyAttempt[],
    legacyCisAttempts: byName.parsed_cis_statements as LegacyAttempt[],
    links: byName.upload_links.map(stripIdentity) as Link[],
    batches: byName.document_batches as Batch[],
    documents: byName.documents as Document[],
    attempts: byName.document_parse_attempts as Attempt[],
    migrationMap: byName.document_migration_map as MigrationMap[],
    issues: byName.document_migration_issues as Issue[],
    databaseCheck: databaseCheck as CanonicalSnapshot["databaseCheck"],
  };
}

async function main() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key)
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const report = compareCanonicalSnapshot(await loadCanonicalSnapshot(client));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.ok) process.exitCode = 1;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Canonical verification failed"}\n`,
    );
    process.exitCode = 2;
  });
}
