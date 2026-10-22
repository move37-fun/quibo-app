import { isDurableStatementQueueEnabled } from "@/config/auto-pipeline";
import { advanceBankCardQueueStep } from "@/lib/bank-statements/pipeline-runner";
import { advanceCisQueueStep } from "@/lib/cis-documents/pipeline-runner";
import { type QueueBindings, withQueueEnv } from "@/lib/pipeline/queue-context";
import {
  parseStatementQueueMessage,
  type StatementQueueMessage,
} from "@/lib/pipeline/queue-message";

type QueueDelivery = { body: unknown; ack(): void; retry(): void };
type QueueBatch = { messages: QueueDelivery[] };

export async function consumeStatementMessage(
  message: StatementQueueMessage,
): Promise<"ack" | "retry"> {
  const outcome =
    message.kind === "bank_card_batch"
      ? await advanceBankCardQueueStep({
          batchId: message.batchId,
          hop: message.hop,
        })
      : await advanceCisQueueStep({
          documentId: message.documentId,
          hop: message.hop,
        });
  return outcome === "retry" ? "retry" : "ack";
}

export async function processStatementQueueBatch(
  batch: QueueBatch,
  env: QueueBindings,
): Promise<void> {
  await withQueueEnv(env, async () => {
    for (const delivery of batch.messages) {
      const message = parseStatementQueueMessage(delivery.body);
      if (!message) {
        console.error("[statement-queue] invalid message envelope");
        delivery.ack();
        continue;
      }
      if (!isDurableStatementQueueEnabled()) {
        delivery.retry();
        continue;
      }
      try {
        const outcome = await consumeStatementMessage(message);
        if (outcome === "ack") delivery.ack();
        else delivery.retry();
      } catch (error) {
        console.error("[statement-queue] message failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        delivery.retry();
      }
    }
  });
}
