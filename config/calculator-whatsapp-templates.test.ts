import { expect, it } from "vitest";
import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";
import { metaTemplates } from "@/lib/whatsapp/meta";
import { renderTemplateBody } from "@/lib/whatsapp/template-render";
import {
  calculatorWhatsAppTemplates,
  estimateDocumentReminderTrialTemplate,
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
    estimateDocumentReminderTrialTemplate,
  ]) {
    expect(JSON.stringify(template)).not.toMatch(/[—–]/);
  }
  expect(returningCaseWhatsAppTemplate.components[0].text).toContain(
    "same email address associated with your case",
  );
});

it("keeps James's approval trial separate from the approved reminder", () => {
  expect(estimateDocumentReminderTrialTemplate.name).toBe(
    "calculator_estimate_document_reminder_v3",
  );
  expect(estimateDocumentReminderTrialTemplate.components[0].text).toContain(
    "It looks like you haven't uploaded your bank statements yet. Use your private link to continue your existing request: {{3}}. Your documents will help us check the figures.",
  );
  expect(
    estimateDocumentReminderTrialTemplate.components[0].text,
  ).not.toContain("If you've already uploaded them, no action is needed.");
  expect(estimateReminderWhatsAppTemplate.name).toBe(
    "calculator_estimate_document_reminder_v2",
  );
});
it("uses the revised service reminder with a private link and refund range", () => {
  expect(estimateReminderWhatsAppTemplate).toMatchObject({
    name: "calculator_estimate_document_reminder_v2",
    language: "en_GB",
    category: "UTILITY",
    components: [
      {
        type: "BODY",
        text: "Hi {{1}}, Quibo here about the CIS refund estimate you requested. The estimate shown when you signed up was {{2}}. If you still need to upload your bank statements, use your private link to continue your existing request: {{3}}. Your documents will help us check the figures. If you've already uploaded them, no action is needed.",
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
  expect(template?.sid).toBe(
    "meta:calculator_estimate_document_reminder_v2:en_GB",
  );
  const body = renderTemplateBody(template.body, {
    "1": "Dave",
    "2": "£1,200 - £1,800",
    "3": "https://quibo.co.uk/upload/synthetic-token",
  });
  expect(body).toContain(
    "The estimate shown when you signed up was £1,200 - £1,800",
  );
  expect(body).toContain("Hi Dave");
  expect(body).toContain("https://quibo.co.uk/upload/synthetic-token");
  expect(body).not.toContain("{{");
});
