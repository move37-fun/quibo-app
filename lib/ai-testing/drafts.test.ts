import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { savePromptDraft } from "./drafts";
import { seedPromptTemplate } from "./prompt-template";

const actor = { id: "admin", role: "admin", email: "admin@example.invalid" };

it("saves a validated edit as a new immutable numbered draft", async () => {
  const inserted: Record<string, unknown>[] = [];
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.order = () => chain;
  chain.limit = () => chain;
  chain.maybeSingle = async () => ({ data: { version: 3 }, error: null });
  chain.insert = (row: Record<string, unknown>) => {
    inserted.push(row);
    return chain;
  };
  chain.single = async () => ({
    data: { id: "draft-4", version: 4 },
    error: null,
  });
  const client = { from: () => chain } as unknown as SupabaseClient;
  const template = `${seedPromptTemplate("bank_parse")}\nCheck printed headings carefully.`;
  expect(
    await savePromptDraft(client, {
      kind: "bank_parse",
      template,
      changeNote: "Clarify headings",
      actor: actor as never,
    }),
  ).toMatchObject({ id: "draft-4", version: 4 });
  expect(inserted[0]).toMatchObject({
    kind: "bank_parse",
    version: 4,
    status: "draft",
    is_active: false,
    prompt_text: template,
    content_sha256: createHash("sha256").update(template).digest("hex"),
    created_by: "admin",
  });
});

it("rejects rule disclosure and an unqualified change note before persistence", async () => {
  const from = vi.fn();
  const client = { from } as unknown as SupabaseClient;
  await expect(
    savePromptDraft(client, {
      kind: "bank_parse",
      template: "Make opening balance plus money in match closing",
      changeNote: "Bad",
      actor: actor as never,
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(from).not.toHaveBeenCalled();
});
