import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("container_and_transport_use_the_same_binary_input_limit", () => {
  expect(readFileSync("worker/gotenberg/Dockerfile", "utf8")).toContain(
    "--api-body-limit=5MiB",
  );
});

it("binds_each_environment_privately_with_new_preparation_closed", async () => {
  const { default: ts } = await import("typescript");
  const read = (path: string) =>
    ts.parseConfigFileTextToJson(path, readFileSync(path, "utf8")).config;
  const app = read("wrangler.jsonc");
  const renderer = read("worker/gotenberg/wrangler.jsonc");
  expect(renderer.workers_dev).toBe(false);
  expect(renderer.preview_urls).toBe(false);
  for (const [environment, service] of [
    ["preview", "quibo-gotenberg-v1-staging"],
    ["production", "quibo-gotenberg-v1-production"],
  ]) {
    expect(app.env[environment].services).toContainEqual({
      binding: "GOTENBERG_V1",
      service,
    });
    expect(app.env[environment].vars.GOTENBERG_PDF_PAGES_ENABLED).toBe("false");
  }
  for (const config of [
    renderer,
    renderer.env.staging,
    renderer.env.production,
  ]) {
    expect(config.containers).toHaveLength(1);
    expect(config.containers[0]).toMatchObject({
      max_instances: 1,
      instance_type: "basic",
      constraints: { jurisdiction: "eu" },
    });
    expect(config.containers[0].image).toMatch(
      /^registry\.cloudflare\.com\/.*@sha256:[a-f0-9]{64}$/,
    );
  }
});

it("CI_checks_the_renderer_and_deploys_it_before_the_app", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  const deploy = readFileSync(".github/workflows/deploy.yml", "utf8");
  expect(ci).toContain("npm run verify:renderer");
  expect(ci).toContain("npm run verify:pdf-rendering");
  expect(deploy).toContain("Deploy changed PDF renderer");
  expect(deploy.indexOf("Deploy changed PDF renderer")).toBeLessThan(
    deploy.indexOf("- name: Deploy worker"),
  );
});
