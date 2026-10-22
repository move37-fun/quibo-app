export type StatementQueueMessage =
  | { version: 1; kind: "bank_card_batch"; batchId: string; hop: number }
  | { version: 1; kind: "cis_document"; documentId: string; hop: number };

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseStatementQueueMessage(
  value: unknown,
): StatementQueueMessage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const message = value as Record<string, unknown>;
  if (
    message.version !== 1 ||
    !Number.isSafeInteger(message.hop) ||
    Number(message.hop) < 0 ||
    Number(message.hop) > 600
  )
    return null;
  if (
    message.kind === "bank_card_batch" &&
    Object.keys(message).sort().join(",") === "batchId,hop,kind,version" &&
    typeof message.batchId === "string" &&
    UUID.test(message.batchId)
  )
    return message as StatementQueueMessage;
  if (
    message.kind === "cis_document" &&
    Object.keys(message).sort().join(",") === "documentId,hop,kind,version" &&
    typeof message.documentId === "string" &&
    UUID.test(message.documentId)
  )
    return message as StatementQueueMessage;
  return null;
}
