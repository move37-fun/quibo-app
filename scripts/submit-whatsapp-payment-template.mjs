/** Submit the payment receipt utility template to the current Meta account. Dry run by default. */
const name = "payment_confirmation_table_v2";
const payload = {
  name,
  language: "en_GB",
  category: "UTILITY",
  components: [
    {
      type: "BODY",
      text: "Hi {{1}}, we've received your payment of {{2}} for your Quibo filing table. Open your filing table and HMRC guide here: {{3}}. Keep this message to open your table again, and keep your link private. Reply STOP to stop WhatsApp messages.",
      example: {
        body_text: [
          [
            "Alex",
            "£99.00",
            `https://quibo.co.uk/api/paid-return/${"a".repeat(64)}`,
          ],
        ],
      },
    },
  ],
};

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--yes"))
    throw new Error(
      "Usage: node scripts/submit-whatsapp-payment-template.mjs [--yes]",
    );
  console.log(JSON.stringify(payload, null, 2));
  if (!args.includes("--yes")) {
    console.log(
      "Dry run. Nothing submitted. Set META_WHATSAPP_ACCESS_TOKEN, META_WHATSAPP_BUSINESS_ACCOUNT_ID and META_WHATSAPP_GRAPH_VERSION, then pass --yes to submit.",
    );
    return;
  }
  const account = process.env.META_WHATSAPP_BUSINESS_ACCOUNT_ID;
  const version = process.env.META_WHATSAPP_GRAPH_VERSION;
  const token = process.env.META_WHATSAPP_ACCESS_TOKEN;
  if (
    !/^\d+$/.test(account ?? "") ||
    !/^v\d+\.\d+$/.test(version ?? "") ||
    !token
  )
    throw new Error(
      "Meta account, Graph version and access token are required.",
    );
  const url = `https://graph.facebook.com/${version}/${account}/message_templates`;
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
  const options = {
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  };
  const existing = await fetch(
    `${url}?name=${name}&fields=name,language,status,category,components`,
    options,
  );
  if (!existing.ok)
    throw new Error(`Template lookup failed: HTTP ${existing.status}`);
  const found =
    (await existing.json()).data?.filter(
      (t) => t.name === name && t.language === "en_GB",
    ) ?? [];
  if (found.length) {
    const template = found[0];
    if (
      template.category !== "UTILITY" ||
      template.components?.find((c) => c.type === "BODY")?.text !==
        payload.components[0].text
    )
      throw new Error(
        "An existing template has different wording or category. Review it before using this name.",
      );
    console.log(`Existing template status: ${template.status}`);
  } else {
    const response = await fetch(url, {
      ...options,
      method: "POST",
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok)
      throw new Error(`Submission failed: HTTP ${response.status}`);
    // No provider error text: it may echo credentials or customer data.
    const result = await response.json();
    console.log(`Submitted. Status: ${result.status ?? "PENDING"}`);
  }
  console.log(
    `After APPROVED / UTILITY, configure META_WHATSAPP_PAYMENT_TABLE_TEMPLATE=meta:${name}:en_GB. This script sends no messages and changes no Worker configuration.`,
  );
}
main().catch(() => {
  console.error(
    "Template submission could not complete. Check account configuration and template status in WhatsApp Manager before retrying.",
  );
  process.exitCode = 1;
});
