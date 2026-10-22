import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { seedPromptTemplate } from "./prompt-template";
import { resolvePromptVersion } from "./prompts";

const template = seedPromptTemplate("bank_parse");
const hash = createHash("sha256").update(template).digest("hex");

function client(
  options: {
    pinnedId?: string;
    status?: string;
    readError?: boolean;
    template?: string;
  } = {},
) {
  const calls: string[] = [];
  const id = options.pinnedId ?? "version-1";
  const selected = options.template ?? template;
  const fake = {
    rpc: async (name: string) => {
      calls.push(name);
      return { data: { bank_parse: id }, error: null };
    },
    from: (table: string) => {
      calls.push(table);
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () =>
          table === "ai_test_runs"
            ? { data: { prompt_version_ids: { bank_parse: id } }, error: null }
            : options.readError
              ? { data: null, error: { message: "offline" } }
              : {
                  data: {
                    id,
                    kind: "bank_parse",
                    version: 1,
                    status: options.status ?? "published",
                    prompt_text: selected,
                    content_sha256: createHash("sha256")
                      .update(selected)
                      .digest("hex"),
                  },
                  error: null,
                },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { fake, calls };
}

it("pins a live prompt and accepts an inactive historical publication by ID", async () => {
  const { fake, calls } = client();
  const resolved = await resolvePromptVersion({
    client: fake,
    kind: "bank_parse",
    scope: { kind: "live", batchId: "batch" },
  });
  expect(resolved).toMatchObject({
    id: "version-1",
    text: template,
    contentSha256: hash,
  });
  expect(calls[0]).toBe("pin_live_prompt_versions");
});

it("permits a draft only for its pinned admin run", async () => {
  const { fake } = client({ status: "draft" });
  await expect(
    resolvePromptVersion({
      client: fake,
      kind: "bank_parse",
      scope: { kind: "live", batchId: "batch" },
    }),
  ).rejects.toThrow();
  await expect(
    resolvePromptVersion({
      client: fake,
      kind: "bank_parse",
      scope: { kind: "admin_test", runId: "run", draftId: "other" },
    }),
  ).rejects.toThrow();
  expect(
    (
      await resolvePromptVersion({
        client: fake,
        kind: "bank_parse",
        scope: { kind: "admin_test", runId: "run", draftId: "version-1" },
      })
    ).status,
  ).toBe("draft");
});

it("fails closed when the pinned row is missing or unreadable", async () => {
  const { fake } = client({ readError: true });
  await expect(
    resolvePromptVersion({
      client: fake,
      kind: "bank_parse",
      scope: { kind: "live", batchId: "batch" },
    }),
  ).rejects.toThrow("Pinned AI prompt is unavailable");
});
