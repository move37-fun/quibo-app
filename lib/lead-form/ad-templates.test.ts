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

it("routes two creative-test ads through the same approved £99 template", () => {
  env.formId = "1607155283985948";
  const shared = {
    estimateSid: "meta:lead_form_intake_refund_99_v1:en",
    marketingOffer: "when_ready_99",
  };
  env.value = JSON.stringify({
    ads: { "52555561990740": shared, "52555564265340": shared },
  });
  expect(loadAdTemplates("1607155283985948", "52555561990740")).toEqual({
    status: "selected",
    templates: shared,
  });
  expect(loadAdTemplates("1607155283985948", "ag:52555564265340")).toEqual({
    status: "selected",
    templates: shared,
  });
});

it("strips the ag: prefix Meta writes on every real ad id", () => {
  env.formId = "1607155283985948";
  env.value = JSON.stringify({
    ads: {
      "52552654771940": {
        estimateSid: "meta:lead_form_intake_refund_99_v1:en",
      },
      "52552670745940": {
        estimateSid: "meta:lead_form_intake_refund_49_v1:en",
        offer: "upfront_49",
      },
    },
  });
  // Verbatim from the Quibo_Leads_NEW sheet for the 9 Nov 2026 live leads. Without
  // the strip these resolve to `legacy`, which is what sent a £49 lead the generic
  // template and the pay-at-end journey.
  expect(loadAdTemplates("1607155283985948", "ag:52552670745940")).toEqual({
    status: "selected",
    templates: {
      estimateSid: "meta:lead_form_intake_refund_49_v1:en",
      offer: "upfront_49",
    },
  });
  expect(loadAdTemplates("1607155283985948", " ag:52552654771940 ")).toEqual({
    status: "selected",
    templates: { estimateSid: "meta:lead_form_intake_refund_99_v1:en" },
  });
});

it("strips only the ad prefix, and logs an id it cannot place", () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  env.formId = "1607155283985948";
  env.value = JSON.stringify({
    ads: {
      "52552654771940": {
        estimateSid: "meta:lead_form_intake_refund_99_v1:en",
      },
    },
  });
  // The campaign id of the very same campaign. It is the WRONG id rather than a
  // differently spelled one, so it must miss rather than be coerced into a lookup.
  expect(loadAdTemplates("1607155283985948", "c:52552654771540")).toEqual({
    status: "legacy",
  });
  // A bare prefix is an empty id, never a wildcard onto the first configured ad.
  expect(loadAdTemplates("1607155283985948", "ag:")).toEqual({
    status: "legacy",
  });
  expect(logged).toHaveBeenCalledWith(
    "[lead-form] ad id is not in the template map",
    { adId: "c:52552654771540" },
  );
  logged.mockRestore();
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
])("fails closed on missing or malformed template configuration", (value) => {
  env.formId = "f:campaign-3";
  env.value = value;
  expect(loadAdTemplates("f:campaign-3", "101")).toEqual({
    status: "error",
    reason: "not_configured",
  });
});
