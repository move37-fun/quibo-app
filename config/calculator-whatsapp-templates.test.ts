import { expect, it } from "vitest";
import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";
import { metaTemplates } from "@/lib/whatsapp/meta";
import { renderTemplateBody } from "@/lib/whatsapp/template-render";
import {
  calculatorWhatsAppTemplates,
  estimateReminderWhatsAppTemplate,
} from "./calculator-whatsapp-templates";

it("renders the approved calculator estimate payload with WhatsApp emphasis and the private link", () => {
  // Exercise the real transport's template parser, not a separate local renderer.
  const templates = metaTemplates({
    data: calculatorWhatsAppTemplates.map((t) => ({
      ...t,
      status: "APPROVED",
    })),
  });
  expect(templates).toHaveLength(2);
  const body = renderTemplateBody(templates[0].body, {
    "1": "Alex",
    "2": "£900 - £1,100",
    "3": "https://example.com/estimate/synthetic-token",
  });
  expect(body).toContain("your *estimated CIS refund* is *£900 - £1,100*");
  expect(body).toContain(
    "Continue here: https://example.com/estimate/synthetic-token",
  );
  expect(body).toContain(
    `expires *${UPLOAD_TOKEN_TTL_DAYS} days* after you register`,
  );
  expect(body).toContain("you can return using this same *private link*");
  expect(body).toContain(
    "This is an estimate; your documents will confirm the figures.",
  );
  expect(body).toContain("Reply STOP");
  expect(body).not.toMatch(/\{\{|exampletoken|£1,200/);
});

it("renders the no-figure template without sample refund amounts", () => {
  const template = calculatorWhatsAppTemplates[1];
  const body = renderTemplateBody(template.components[0].text, {
    "1": "Alex",
    "2": "https://example.com/upload/synthetic-token",
  });
  expect(body).toContain(
    "Continue here: https://example.com/upload/synthetic-token",
  );
  expect(body).not.toMatch(/£|estimated CIS refund|\{\{/);
});

it("keeps every template body and sample free of long dashes", async () => {
  const { returningCaseWhatsAppTemplate } = await import(
    "./calculator-whatsapp-templates"
  );
  for (const template of [
    ...calculatorWhatsAppTemplates,
    returningCaseWhatsAppTemplate,
    estimateReminderWhatsAppTemplate,
  ]) {
    expect(JSON.stringify(template)).not.toMatch(/[—–]/);
  }
  expect(returningCaseWhatsAppTemplate.components[0].text).toContain(
    "same email address associated with your case",
  );
});
it("places the private link above the requested reminder and quotes a full range", () => {
  expect(estimateReminderWhatsAppTemplate).toMatchObject({
    name: "calculator_estimate_reminder_v1",
    language: "en_GB",
    category: "UTILITY",
    components: [
      {
        type: "BODY",
        text: "Your private upload link:\n{{3}}\n\nHi {{1}}, Quibo here. Just a reminder that we estimate you are owed {{2}} from HMRC. We are here to help you get this money back into your bank account! Just follow the link above, upload your bank statements, and we’ll guide you through the rest.",
        example: {
          body_text: [
            [
              "Dave",
              "£1,200 - £1,800",
              "https://quibo.co.uk/upload/exampletoken",
            ],
          ],
        },
      },
    ],
  });
});

it("renders the approved reminder through the same Meta parser used for sending", () => {
  const [template] = metaTemplates({
    data: [{ ...estimateReminderWhatsAppTemplate, status: "APPROVED" }],
  });
  expect(template?.sid).toBe("meta:calculator_estimate_reminder_v1:en_GB");
  const body = renderTemplateBody(template.body, {
    "1": "Dave",
    "2": "£1,200 - £1,800",
    "3": "https://quibo.co.uk/upload/synthetic-token",
  });
  expect(body).toContain("we estimate you are owed £1,200 - £1,800 from HMRC");
  expect(
    body.indexOf("https://quibo.co.uk/upload/synthetic-token"),
  ).toBeLessThan(body.indexOf("Hi Dave"));
  expect(body).not.toContain("{{");
});
