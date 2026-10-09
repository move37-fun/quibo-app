import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { newPreparationProfile } from "./pdf-rendering";

vi.mock("@/lib/env", () => ({ readEnv: (key: string) => process.env[key] }));
afterEach(() => vi.unstubAllEnvs());
it("flag_defaults_legacy", () => {
  vi.stubEnv("GOTENBERG_PDF_PAGES_ENABLED", undefined);
  expect(newPreparationProfile()).toBe("legacy-v1");
});
it("only_explicit_true_selects_branded_preparation", () => {
  vi.stubEnv("GOTENBERG_PDF_PAGES_ENABLED", "true");
  expect(newPreparationProfile()).toBe("gotenberg-v1");
  vi.stubEnv("GOTENBERG_PDF_PAGES_ENABLED", "yes");
  expect(newPreparationProfile()).toBe("legacy-v1");
});

it("binding_type_generation_keeps_browser_runtime_types", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  expect(pkg.scripts["cf-typegen"]).toContain("--include-runtime false");
});
