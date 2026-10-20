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
              "£1,200 – £1,800",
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
