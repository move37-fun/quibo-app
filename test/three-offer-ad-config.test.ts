import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("maps the three campaign ads to their matching presentation offers in both environments", () => {
  const config = readFileSync("wrangler.jsonc", "utf8");
  const values = [
    ...config.matchAll(/"LEAD_FORM_AD_TEMPLATES":\s*("(?:\\.|[^"\\])*")/g),
  ];
  expect(values).toHaveLength(2);
  for (const [, raw] of values) {
    const { ads } = JSON.parse(JSON.parse(raw));
    expect(ads["52552654771940"]).toMatchObject({
      estimateSid: "meta:lead_form_intake_refund_99_v1:en",
      marketingOffer: "when_ready_99",
    });
    expect(ads["52552654771940"].offer).toBeUndefined();
    expect(ads["52552670745940"]).toMatchObject({
      offer: "upfront_49",
      marketingOffer: "upfront_49",
    });
    expect(ads["52552670745740"]).toMatchObject({
      offer: "guided_149",
      marketingOffer: "guided_149",
    });
  }
});
