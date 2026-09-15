/**
 * Narrow a CIS submission's files + parse statuses to the shape the runner receives, and
 * load that view for one submission.
 *
 * The mapper is pure, so the privacy boundary (see lib/admin/parse-view.ts) is testable
 * without a database or a render.
 */

import "server-only";
import type { ParseFileView } from "@/lib/admin/parse-view";
import {
  type CisParseFileTarget,
  getCisParseTarget,
} from "@/lib/cis-documents/parse-target";
import { getParsedCisStatementsForDocument } from "@/lib/cis-documents/parsed-store";
import { reconcileCisStatement } from "@/lib/statement-parse/cis-statement";
import {
  type FileParseStatus,
  summarizeFiles,
} from "@/lib/statement-parse/file-status";
import type { ParsedCisStatement } from "@/lib/statement-parse/types";

/** A submission's files, plus whether their state could be read at all. */
export interface CisDocumentParse {
  documentId: string;
  files: ParseFileView[];
  /**
   * True when parsed_cis_statements could not be read. The runner then shows nothing and
   * offers no Parse button: without knowing what already reconciled, the only options are
   * to guess — which risks re-transmitting — or to say so. Mirrors the route's 503
   * `read_failed`.
   */
  readFailed: boolean;
}

/** Map files + statuses (index-aligned) to the client shape. Never compacts. */
export function toCisParseFiles(
  files: readonly CisParseFileTarget[],
  statuses: readonly FileParseStatus<ParsedCisStatement>[],
): ParseFileView[] {
  return files.map((file, i) => {
    // Default to no_file, never unparsed: "unparsed" would invite a transmission for a
    // file whose state we do not actually know.
    const status = statuses[i] ?? { kind: "no_file" as const };
    return {
      path: file.path || null,
      name: file.name || `File ${i + 1}`,
      status: status.kind,
      reconCode: status.kind === "failed" ? status.reconCode : null,
      detail: status.kind === "failed" ? status.detail : null,
    };
  });
}

/**
 * Load one submission's parse view.
 *
 * Resolves its files through the SAME resolver the route uses, so the card and the route
 * agree on what an index means — a card built from a different ordering would parse the
 * wrong document under the right name.
 */
export async function loadCisDocumentParse(
  documentId: string,
): Promise<CisDocumentParse> {
  const resolved = await getCisParseTarget(documentId);
  if (!resolved.ok) {
    return { documentId, files: [], readFailed: true };
  }

  const rows = await getParsedCisStatementsForDocument(documentId);
  if (rows === null) {
    return { documentId, files: [], readFailed: true };
  }

  const statuses = summarizeFiles(
    resolved.target.files.map((f) => f.path || null),
    rows,
    reconcileCisStatement,
  );
  return {
    documentId,
    files: toCisParseFiles(resolved.target.files, statuses),
    readFailed: false,
  };
}
