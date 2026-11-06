import { afterEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  formId: undefined as string | undefined,
  value: undefined as string | undefined,
}));
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => {
    if (key === "LEAD_FORM_AD_FORM_ID") return env.formId;
    if (key === "LEAD_FORM_AD_TEMPLATES") return env.value;
    return undefined;
  },
}));

import { loadAdTemplates } from "./ad-templates";

const config = {
  ads: {
    "101": { fallbackSid: "HX_ad_1", estimateSid: "HX_ad_1_estimate" },
    "102": { fallbackSid: "HX_ad_2" },
    "103": { fallbackSid: "HX_ad_3" },
  },
};

afterEach(() => {
  env.formId = undefined;
  env.value = undefined;
});

it("selects only the templates allowlisted for the exact ad and form", () => {
  env.formId = "f:campaign-3";
  env.value = JSON.stringify(config);
  expect(loadAdTemplates("f:campaign-3", "101")).toEqual({
    status: "selected",
    templates: config.ads["101"],
  });
  expect(loadAdTemplates("f:campaign-3", "102")).toEqual({
    status: "selected",
    templates: config.ads["102"],
  });
  expect(loadAdTemplates("f:other", "101")).toEqual({
    status: "legacy",
  });
  expect(loadAdTemplates("f:campaign-3", "999")).toEqual({
    status: "legacy",
  });
});

it("uses the existing template for missing or unknown ad IDs", () => {
  env.formId = "f:campaign-3";
  env.value = JSON.stringify(config);
  expect(loadAdTemplates("f:campaign-3")).toEqual({ status: "legacy" });
  expect(loadAdTemplates("f:campaign-3", " ")).toEqual({
    status: "legacy",
  });
  expect(loadAdTemplates("f:legacy")).toEqual({ status: "legacy" });
  env.value = undefined;
  env.formId = undefined;
  expect(loadAdTemplates("f:legacy")).toEqual({ status: "legacy" });
});

it("accepts an approved Meta estimate template without an ad-specific no-figure template", () => {
  env.formId = "1607155283985948";
  env.value = JSON.stringify({
    ads: {
      "52552654771940": {
        estimateSid: "meta:lead_form_intake_refund_99_v1:en",
      },
    },
  });
  expect(loadAdTemplates("1607155283985948", "52552654771940")).toEqual({
    status: "selected",
    templates: { estimateSid: "meta:lead_form_intake_refund_99_v1:en" },
  });
});

it("keeps unrelated legacy forms working when the ad map is malformed", () => {
  env.formId = "f:campaign-3";
  env.value = "{";
  expect(loadAdTemplates("f:legacy")).toEqual({ status: "legacy" });
  expect(loadAdTemplates("f:campaign-3")).toEqual({ status: "legacy" });
  expect(loadAdTemplates("f:campaign-3", "101")).toEqual({
    status: "error",
    reason: "not_configured",
  });
});

it.each([
  undefined,
  "{",
  JSON.stringify({ ...config, ads: { "101": { fallbackSid: " " } } }),
  JSON.stringify({
    ...config,
    ads: {
      "101": { fallbackSid: "HX_same" },
      "102": { fallbackSid: "HX_same" },
    },
  }),
])(
  "fails closed on missing, malformed, or shared template configuration",
  (value) => {
    env.formId = "f:campaign-3";
    env.value = value;
    expect(loadAdTemplates("f:campaign-3", "101")).toEqual({
      status: "error",
      reason: "not_configured",
    });
  },
);
