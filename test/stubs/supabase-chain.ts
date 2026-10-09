/**
 * A minimal stand-in for the Supabase query builder, so the admin read helpers can be
 * unit-tested without a database.
 *
 * Every builder method returns the same thenable, so any chain order works
 * (`.select().order().range()`, `.select().in()`, …) and awaiting anywhere in the chain
 * resolves the queued result. Each `from()` call consumes one queued result and records
 * the table plus every method invoked on it, so a test can assert the projection, the
 * ordering and the cap — not merely the return value.
 */

export interface ChainResult {
  data: unknown;
  error: unknown;
  /** Reject instead of resolving, to exercise a helper's catch branch. */
  throws?: boolean;
  /** For `{ count: "exact", head: true }` reads — the exact row count. */
  count?: number;
}

export interface ChainCall {
  table: string;
  methods: { name: string; args: unknown[] }[];
}

/** The builder methods the admin reads use, plus `update` for the one write that is stubbed. */
const METHODS = [
  "select",
  "order",
  "range",
  "in",
  "eq",
  "limit",
  "maybeSingle",
  "update",
  // Added for the two-marker CIS-arrival reads (lib/case-status/store.ts,
  // lib/admin/overview.ts): both filter on `.or("submitted_at.not.is.null,
  // statements_received_at.not.is.null")`, and the admin one also excludes null
  // lead ids with `.not()`.
  "or",
  "not",
  "is",
] as const;

export function chainClient(queue: ChainResult[], calls: ChainCall[]) {
  return {
    from(table: string) {
      const record: ChainCall = { table, methods: [] };
      calls.push(record);
      const result = queue.shift() ?? { data: [], error: null };
      const chain: Record<string, unknown> = {
        // `await thenable` calls `then(resolve, reject)` and only settles once one of
        // them is invoked — the return value of `then` itself is discarded. So the
        // throws branch must call `reject`, not merely return a rejected promise.
        // biome-ignore lint/suspicious/noThenProperty: intentional thenable, mirrors Supabase's builder.
        then: (
          resolve: (value: ChainResult) => unknown,
          reject: (reason: unknown) => unknown,
        ) =>
          result.throws
            ? reject(new Error("supabase stub: forced failure"))
            : Promise.resolve(result).then(resolve),
      };
      for (const name of METHODS) {
        chain[name] = (...args: unknown[]) => {
          record.methods.push({ name, args });
          return chain;
        };
      }
      return chain;
    },
  };
}
