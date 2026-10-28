/** Preview by default; --submit creates the calculator templates for Meta review. */
import {
  calculatorWhatsAppTemplates,
  estimateDocumentReminderTrialTemplate,
  estimateReminderWhatsAppTemplate,
  returningCaseWhatsAppTemplate,
} from "../config/calculator-whatsapp-templates";

const args = process.argv.slice(2);
if (
  args.some(
    (arg) =>
      !["--submit", "--returning", "--reminder", "--reminder-v3"].includes(arg),
  ) ||
  ["--returning", "--reminder", "--reminder-v3"].filter((arg) =>
    args.includes(arg),
  ).length > 1
) {
  throw new Error(
    "Usage: tsx scripts/submit-calculator-whatsapp-templates.mts [--submit] [--returning | --reminder | --reminder-v3]",
  );
}
// Select returning wording explicitly so approval retries never recreate signup templates.
const templates = args.includes("--reminder-v3")
  ? [estimateDocumentReminderTrialTemplate]
  : args.includes("--reminder")
    ? [estimateReminderWhatsAppTemplate]
    : args.includes("--returning")
      ? [returningCaseWhatsAppTemplate]
      : calculatorWhatsAppTemplates;
if (!args.includes("--submit")) {
  console.log(JSON.stringify(templates, null, 2));
} else {
  const token = process.env.META_WHATSAPP_ACCESS_TOKEN;
  const account = process.env.META_WHATSAPP_BUSINESS_ACCOUNT_ID;
  const version = process.env.META_WHATSAPP_GRAPH_VERSION;
  if (
    !token ||
    !/^\d+$/.test(account ?? "") ||
    !/^v\d+\.\d+$/.test(version ?? "")
  ) {
    throw new Error(
      "Set META_WHATSAPP_ACCESS_TOKEN, META_WHATSAPP_BUSINESS_ACCOUNT_ID and META_WHATSAPP_GRAPH_VERSION before submitting.",
    );
  }
  // Bound to the independently billed Quibo account; never create on Twilio's WABA.
  if (account !== "1140247398511626")
    throw new Error("Expected the Quibo WhatsApp Business account.");
  for (const template of templates) {
    const response = await fetch(
      `https://graph.facebook.com/${version}/${account}/message_templates`,
      {
        method: "POST",
        redirect: "manual",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(template),
        signal: AbortSignal.timeout(15000),
      },
    ).catch(() => {
      throw new Error(
        "Meta transport failed; check template status before retrying.",
      );
    });
    // Never print provider error text or headers: they may echo credentials.
    const result = (await response.json().catch(() => null)) as {
      id?: string;
      status?: string;
      error?: { code?: number };
    } | null;
    if (!response.ok || !result?.id) {
      throw new Error(
        `Submission failed for ${template.name}: HTTP ${response.status}, code ${result?.error?.code ?? "unknown"}. Inspect WhatsApp Manager before retrying.`,
      );
    }
    console.log(
      `${template.name}: id=${result.id}, status=${result.status ?? "submitted"}`,
    );
  }
}
