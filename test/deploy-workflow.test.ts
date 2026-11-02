import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(
  fileURLToPath(new URL("../.github/workflows/deploy.yml", import.meta.url)),
  "utf8",
);

describe("deployment Supabase CLI contract", () => {
  it("pins the CLI version instead of silently adopting a new target default", () => {
    expect(workflow).toMatch(
      /uses:\s+supabase\/setup-cli@v3[\s\S]*?version:\s+2\.84\.2/,
    );
  });

  it("pushes migrations to the linked environment project", () => {
    const migrationStep = workflow.match(
      /- name: Apply database migrations([\s\S]*?)(?=\n {6}- name:|\n\s*# Renderer changes)/,
    )?.[1];
    expect(migrationStep).toContain("supabase link --project-ref");
    expect(migrationStep).toContain("supabase db push --include-all --linked");
  });
});
