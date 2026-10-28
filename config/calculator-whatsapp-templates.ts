import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";

// WhatsApp uses single asterisks for bold. Keep the link itself unformatted.
const greeting = "Hi {{1}}, it’s Quibo. ";
const continuation =
  "Have your CIS and bank statements ready. If you haven’t finished, you can return using this same *private link*. " +
  `It expires *${UPLOAD_TOKEN_TTL_DAYS} days* after you register, so keep this message and don’t share the link.\n\n` +
  "Reply STOP to stop WhatsApp messages.";

/** Meta approval payloads; samples are synthetic and are never used as send defaults. */
export const calculatorWhatsAppTemplates = [
  {
    name: "calculator_intake_refund_v1",
    language: "en_GB",
    category: "UTILITY",
    components: [
      {
        type: "BODY",
        text:
          greeting +
          "Based on the monthly pay you entered, your *estimated CIS refund* is *{{2}}*. " +
          "This is an estimate; your documents will confirm the figures.\n\n" +
          "Continue here: {{3}}\n\n" +
          continuation,
        example: {
          body_text: [
            [
              "Dave",
              "£1,200 - £1,800",
              "https://quibo.co.uk/estimate/exampletoken",
            ],
          ],
        },
      },
    ],
  },
  {
    name: "calculator_intake_link_v1",
    language: "en_GB",
    category: "UTILITY",
    components: [
      {
        type: "BODY",
        text:
          greeting +
          "Here is your link to continue your *CIS refund check*.\n\n" +
          "Continue here: {{2}}\n\n" +
          continuation,
        example: {
          body_text: [["Dave", "https://quibo.co.uk/upload/exampletoken"]],
        },
      },
    ],
  },
];

/** Returning customers resume their case without new-signup or fresh-estimate claims. */
export const returningCaseWhatsAppTemplate = {
  name: "returning_case_link_v1",
  language: "en_GB",
  category: "UTILITY",
  components: [
    {
      type: "BODY",
      text:
        "It's Quibo. You asked to return to your existing CIS refund case.\n\n" +
        "*Your case link*\nOpen your private link to pick up where you left off:\n{{1}}\n\n" +
        "Keep this message and don't share your private link.\n\n" +
        "*Prefer email?*\nSelect Sign in in the navigation bar at quibo.co.uk, enter the same email address associated with your case, and click the link sent to your email inbox.\n\n" +
        "Reply STOP to stop WhatsApp messages.",
      example: { body_text: [["https://quibo.co.uk/upload/exampletoken"]] },
    },
  ],
};

/** Manual follow-up on the customer's existing estimate and document upload. */
export const estimateReminderWhatsAppTemplate = {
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
};

/** Approval trial for James's direct reminder; v2 remains the live picker template. */
export const estimateDocumentReminderTrialTemplate = {
  name: "calculator_estimate_document_reminder_v3",
  language: "en_GB",
  category: "UTILITY",
  components: [
    {
      type: "BODY",
      text: "Hi {{1}}, Quibo here about the CIS refund estimate you requested. The estimate shown when you signed up was {{2}}. It looks like you haven't uploaded your bank statements yet. Use your private link to continue your existing request: {{3}}. Your documents will help us check the figures.",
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
};
