import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { expect, it } from "vitest";

// This intentionally uses a real local Workerd Queue delivery. The AI runner is
// replaced with a controlled stream so the test cannot disclose customer data.
it.skipIf(process.env.RUN_STATEMENT_QUEUE_INTEGRATION !== "1")(
  "keeps a Queue invocation alive while a model stream exceeds 30 seconds",
  async () => {
    const compiled = await build({
      entryPoints: ["worker/statement-queue.ts"],
      bundle: true,
      write: false,
      platform: "neutral",
      format: "esm",
      target: "es2022",
      external: ["node:async_hooks"],
      plugins: [
        {
          name: "controlled-statement-runner",
          setup(plugin) {
            plugin.onResolve({ filter: /^@\// }, (args) => {
              if (args.path === "@/config/auto-pipeline")
                return { path: "gate", namespace: "controlled" };
              if (args.path.endsWith("/pipeline-runner"))
                return { path: "runner", namespace: "controlled" };
              return { path: `${process.cwd()}/${args.path.slice(2)}.ts` };
            });
            plugin.onLoad(
              { filter: /.*/, namespace: "controlled" },
              (args) => ({
                contents:
                  args.path === "gate"
                    ? "export const isDurableStatementQueueEnabled = () => true;"
                    : `import { currentQueueEnv } from "@/lib/pipeline/queue-context";
                       async function delayed() {
                         await new Promise((resolve) => setTimeout(resolve, 31_000));
                         await currentQueueEnv().EVIDENCE.put("completed", "yes");
                         return "done";
                       }
                       export const advanceBankCardQueueStep = delayed;
                       export const advanceCisQueueStep = delayed;`,
                loader: "js",
              }),
            );
          },
        },
      ],
    });
    const script = `${compiled.outputFiles[0].text}\nexport default { queue: processStatementQueueBatch };`;
    const mf = new Miniflare({
      workers: [
        {
          config: {
            name: "statement-test-worker",
            compatibilityDate: "2026-10-13",
            compatibilityFlags: ["nodejs_compat"],
            triggers: [
              {
                type: "queue",
                name: "statement-test",
                maxBatchSize: 1,
                maxBatchTimeout: 0,
              },
            ],
            manifest: {
              mainModule: "index.mjs",
              modulesRoot: "/",
              modules: { "index.mjs": { type: "esm", contents: script } },
            },
            env: {
              STATEMENT_QUEUE: { type: "queue", name: "statement-test" },
              EVIDENCE: { type: "kv" },
            },
          },
        },
      ],
    });
    try {
      const producer = await mf.getQueueProducer("STATEMENT_QUEUE");
      await producer.send({
        version: 1,
        kind: "bank_card_batch",
        batchId: "11111111-1111-4111-8111-111111111111",
        hop: 0,
      });
      const { EVIDENCE: evidence } = await mf.getBindings<{
        EVIDENCE: { get(key: string): Promise<string | null> };
      }>();
      const deadline = Date.now() + 45_000;
      while (
        (await evidence.get("completed")) !== "yes" &&
        Date.now() < deadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      expect(await evidence.get("completed")).toBe("yes");
    } finally {
      await mf.dispose();
    }
  },
  50_000,
);
