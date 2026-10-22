import { getCloudflareContext } from "@opennextjs/cloudflare";
import { currentQueueEnv, type QueueBindings } from "./queue-context";
import type { StatementQueueMessage } from "./queue-message";

function producer() {
  const fromQueue = currentQueueEnv()?.STATEMENT_QUEUE;
  if (fromQueue) return fromQueue;
  try {
    return (getCloudflareContext().env as unknown as QueueBindings)
      .STATEMENT_QUEUE;
  } catch {
    return undefined;
  }
}

export async function enqueueStatementWork(
  message: StatementQueueMessage,
): Promise<boolean> {
  const queue = producer();
  if (!queue) return false;
  try {
    await queue.send(message);
    return true;
  } catch (error) {
    console.error("[statement-queue] enqueue failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
