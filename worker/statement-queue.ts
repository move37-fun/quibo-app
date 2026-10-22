import { isDurableStatementQueueEnabled } from "@/config/auto-pipeline";
import { type QueueBindings, withQueueEnv } from "@/lib/pipeline/queue-context";
import {
  parseStatementQueueMessage,
  type StatementQueueMessage,
} from "@/lib/pipeline/queue-message";

type QueueDelivery = { body: unknown; ack(): void; retry(): void };
type QueueBatch = { messages: QueueDelivery[] };

/** Tasks 4-5 replace the fail-closed placeholder with one durable pipeline step. */
export async function consumeStatementMessage(
  _message: StatementQueueMessage,
): Promise<"ack" | "retry"> {
  return "retry";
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
