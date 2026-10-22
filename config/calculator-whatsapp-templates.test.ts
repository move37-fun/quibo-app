import { expect, it } from "vitest";
import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";
import { metaTemplates } from "@/lib/whatsapp/meta";
import { renderTemplateBody } from "@/lib/whatsapp/template-render";
import { calculatorWhatsAppTemplates } from "./calculator-whatsapp-templates";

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
  ]) {
    expect(JSON.stringify(template)).not.toMatch(/[—–]/);
  }
  expect(returningCaseWhatsAppTemplate.components[0].text).toContain(
    "same email address associated with your case",
  );
});
