/**
 * Unit tests for scripts/bootstrap-app.helpers.cjs
 */

import {
  TEMPLATE,
  applyReplacements,
  buildReplacementMap,
  deriveHosts,
  deriveIosProjectName,
  deriveScheme,
  isTemplateIdentity,
  normalizeBootstrapConfig,
  patchEnTs,
  validateBundle,
  validatePublicUrl,
  validateSlug,
} from "../../../scripts/bootstrap-app.helpers.cjs";

describe("bootstrap-app.helpers", () => {
  it("deriveScheme removes hyphens and lowercases", () => {
    expect(deriveScheme("acme-tasks")).toBe("acmetasks");
    expect(deriveScheme("My-App")).toBe("myapp");
  });

  it("deriveHosts parses https URL into host variants", () => {
    expect(deriveHosts("https://acmetasks.com")).toEqual({
      host: "acmetasks.com",
      wwwHost: "www.acmetasks.com",
      developHost: "develop.acmetasks.com",
      publicUrl: "https://acmetasks.com",
    });
  });

  it("deriveIosProjectName strips non-alphanumeric", () => {
    expect(deriveIosProjectName("Acme Tasks")).toBe("AcmeTasks");
    expect(deriveIosProjectName("App Starter")).toBe("AppStarter");
  });

  it("isTemplateIdentity detects template slug", () => {
    expect(isTemplateIdentity({ expo: { slug: "app-starter" } })).toBe(true);
    expect(isTemplateIdentity({ expo: { slug: "acme-tasks" } })).toBe(false);
  });

  it("buildReplacementMap produces expected FROM/TO pairs", () => {
    const pairs = buildReplacementMap({
      name: "Acme Tasks",
      slug: "acme-tasks",
      bundle: "com.acme.tasks",
      url: "https://acmetasks.com",
      scheme: "acmetasks",
      sentryProject: "acme-tasks",
    });
    expect(pairs).toContainEqual(["App Starter", "Acme Tasks"]);
    expect(pairs).toContainEqual(["app-starter", "acme-tasks"]);
    expect(pairs).toContainEqual(["appstarter", "acmetasks"]);
    expect(pairs).toContainEqual(["com.example.appstarter", "com.acme.tasks"]);
    expect(pairs).toContainEqual(["https://example.com", "https://acmetasks.com"]);
    expect(pairs).toContainEqual([
      "/tmp/app-starter-ios-export",
      "/tmp/acme-tasks-ios-export",
    ]);
  });

  it("applyReplacements replaces template tokens", () => {
    const pairs = buildReplacementMap({
      name: "Acme",
      slug: "acme",
      bundle: "com.acme.app",
      url: "https://acme.com",
      scheme: "acme",
      sentryProject: "acme",
    });
    const input = "scheme appstarter:// and host example.com";
    expect(applyReplacements(input, pairs)).toBe(
      "scheme acme:// and host acme.com",
    );
  });

  it("patchEnTs updates appName and allRightsReserved only", () => {
    const content = `common: {
    appName: "Wandr",
    allRightsReserved: "Wandr. All rights reserved.",
  },`;
    const out = patchEnTs(content, "Acme Tasks");
    expect(out).toContain('appName: "Acme Tasks"');
    expect(out).toContain(
      'allRightsReserved: "Acme Tasks. All rights reserved."',
    );
  });

  it("validateSlug rejects invalid slugs", () => {
    expect(() => validateSlug("Acme")).toThrow();
    expect(() => validateSlug("1bad")).toThrow();
    expect(() => validateSlug("acme-tasks")).not.toThrow();
  });

  it("validateBundle rejects invalid bundle ids", () => {
    expect(() => validateBundle("Com.Bad")).toThrow();
    expect(() => validateBundle("com.acme.tasks")).not.toThrow();
  });

  it("validatePublicUrl requires https", () => {
    expect(() => validatePublicUrl("http://acme.com")).toThrow();
    expect(validatePublicUrl("https://acme.com/")).toBe("https://acme.com");
  });

  it("normalizeBootstrapConfig derives scheme and defaults sentry project", () => {
    const config = normalizeBootstrapConfig({
      name: "Acme Tasks",
      slug: "acme-tasks",
      bundle: "com.acme.tasks",
      url: "https://acmetasks.com/",
    });
    expect(config.scheme).toBe("acmetasks");
    expect(config.sentryProject).toBe("acme-tasks");
    expect(config.iosProjectName).toBe("AcmeTasks");
    expect(config.url).toBe("https://acmetasks.com");
  });

  it("TEMPLATE constants match app-starter defaults", () => {
    expect(TEMPLATE.slug).toBe("app-starter");
    expect(TEMPLATE.scheme).toBe("appstarter");
  });
});
