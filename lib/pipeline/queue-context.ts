import { AsyncLocalStorage } from "node:async_hooks";

export type QueueBindings = Record<string, unknown> & {
  STATEMENT_QUEUE?: { send(message: unknown): Promise<void> };
};

const queueBindings = new AsyncLocalStorage<QueueBindings>();

export function currentQueueEnv(): QueueBindings | undefined {
  return queueBindings.getStore();
}

export function withQueueEnv<T>(
  env: QueueBindings,
  work: () => Promise<T>,
): Promise<T> {
  return queueBindings.run(env, work);
}
