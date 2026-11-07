/** Direct Cloud API transport. No SDK or Node-only crypto: runs on Workers. */
import "server-only";
import { readEnv } from "@/lib/env";
import { getServiceSupabase } from "@/lib/supabase/server";
import { metaRecipientAllowed, whatsappProvider } from "./provider";
import type { SendPayload, SendResult } from "./send";
import { renderTemplateBody, type WhatsAppTemplate } from "./template-render";
import { hasFixedQuiboLink } from "./tracked-links";

function graphBase(): string | null {
  const version = readEnv("META_WHATSAPP_GRAPH_VERSION");
  return whatsappProvider() === "meta" && /^v\d+\.\d+$/.test(version ?? "")
    ? `https://graph.facebook.com/${version}`
    : null;
}

/** Never follow a provider pagination URL or forward a token to another host. */
async function graph(path: string, body?: unknown): Promise<unknown> {
  const base = graphBase();
  const token = readEnv("META_WHATSAPP_ACCESS_TOKEN");
  if (!base || !token) {
    console.error({
      event: "meta_graph_configuration_failed",
      baseConfigured: Boolean(base),
      tokenConfigured: Boolean(token),
    });
    throw new Error("Meta is not configured.");
  }
  const response = await fetch(`${base}/${path}`, {
    method: body ? "POST" : "GET",
    // Workers rejects "error" before fetching. Manual keeps credentials on this host;
    // the non-2xx guard below refuses any redirect without following its Location.
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  }).catch((error: unknown) => {
    // Never log exception text: invalid headers can include the credential.
    const name = error instanceof Error ? error.name : "unknown";
    console.error({
      event: "meta_graph_transport_failed",
      kind: ["TypeError", "TimeoutError", "AbortError"].includes(name)
        ? name
        : "unknown",
    });
    throw new Error("Meta transport failed.");
  });
  if (!response.ok) {
    const details = (await response.json().catch(() => null)) as {
      error?: { code?: unknown; error_subcode?: unknown };
    } | null;
    // Provider text can echo credentials or recipients. Log numeric codes only.
    console.error({
      event: "meta_graph_request_failed",
      requestId: crypto.randomUUID(),
      status: response.status,
      code:
        typeof details?.error?.code === "number"
          ? details.error.code
          : undefined,
      subcode:
        typeof details?.error?.error_subcode === "number"
          ? details.error.error_subcode
          : undefined,
    });
    throw new Error("Meta request failed.");
  }
  return response.json();
}

type MetaTemplate = WhatsAppTemplate & {
  headerImage?: true;
  bodyVariableKeys: string[];
  urlButtonPrefix?: string;
};

/** Parse approved Utility templates without losing their header or URL action. */
export function metaTemplates(payload: unknown): MetaTemplate[] {
  const data = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    if (
      item?.status !== "APPROVED" ||
      item.category !== "UTILITY" ||
      typeof item.name !== "string" ||
      typeof item.language !== "string" ||
      !/^[a-z0-9_]+$/.test(item.name) ||
      !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(item.language) ||
      !Array.isArray(item.components)
    )
      return [];
    const bodies = item.components.filter(
      (c: { type?: string } | null) => c?.type === "BODY",
    );
    const imageHeaders = item.components.filter(
      (c: { type?: string; format?: string } | null) =>
        c?.type === "HEADER" && c.format === "IMAGE",
    );
    const textHeaders = item.components.filter(
      (c: { type?: string; format?: string } | null) =>
        c?.type === "HEADER" && c.format === "TEXT",
    );
    const footers = item.components.filter(
      (c: { type?: string } | null) => c?.type === "FOOTER",
    );
    const buttonGroups = item.components.filter(
      (c: { type?: string } | null) => c?.type === "BUTTONS",
    );
    // Reject unknown components and duplicates instead of dropping wording or actions.
    if (
      bodies.length !== 1 ||
      imageHeaders.length + textHeaders.length > 1 ||
      footers.length > 1 ||
      buttonGroups.length > 1 ||
      item.components.length !==
        bodies.length +
          imageHeaders.length +
          textHeaders.length +
          footers.length +
          buttonGroups.length ||
      typeof bodies[0].text !== "string"
    )
      return [];
    const body = bodies[0].text as string;
    if (
      [...textHeaders, ...footers].some(
        (component: { text?: unknown }) =>
          typeof component.text !== "string" ||
          !component.text ||
          /[{}]/.test(component.text),
      )
    )
      return [];
    const keys = [
      ...new Set(Array.from(body.matchAll(/\{\{([^}]+)\}\}/g), (m) => m[1])),
    ].sort((a, b) => Number(a) - Number(b));
    if (
      !body ||
      keys.some((key, i) => key !== String(i + 1)) ||
      /[{}]/.test(body.replace(/\{\{\d+\}\}/g, ""))
    )
      return [];
    let urlButtonPrefix: string | undefined;
    if (buttonGroups.length) {
      const buttons = buttonGroups[0].buttons;
      if (!Array.isArray(buttons) || buttons.length !== 1) return [];
      const button = buttons[0] as { type?: unknown; url?: unknown };
      if (
        button.type !== "URL" ||
        typeof button.url !== "string" ||
        !button.url.endsWith("{{1}}")
      )
        return [];
      const prefix = button.url.slice(0, -"{{1}}".length);
      try {
        const parsed = new URL(prefix);
        if (
          parsed.protocol !== "https:" ||
          parsed.username ||
          parsed.password ||
          parsed.search ||
          parsed.hash ||
          !prefix.endsWith("/")
        )
          return [];
      } catch {
        return [];
      }
      urlButtonPrefix = prefix;
    }
    return [
      {
        sid: `meta:${item.name}:${item.language}`,
        name: item.name,
        language: item.language,
        body,
        variables: Object.fromEntries(
          [...keys, ...(urlButtonPrefix ? [String(keys.length + 1)] : [])].map(
            (key) => [key, ""],
          ),
        ),
        bodyVariableKeys: keys,
        ...(imageHeaders.length ? { headerImage: true as const } : {}),
        ...(urlButtonPrefix ? { urlButtonPrefix } : {}),
      },
    ];
  });
}

export async function fetchMetaTemplates(): Promise<
  { ok: true; templates: MetaTemplate[] } | { ok: false; error: string }
> {
  const account = readEnv("META_WHATSAPP_BUSINESS_ACCOUNT_ID");
  if (!/^\d+$/.test(account ?? ""))
    return { ok: false, error: "Meta is not configured." };
  try {
    // Bound pagination. If the account exceeds the limit, fail rather than show an incomplete picker.
    const templates: MetaTemplate[] = [];
    let after = "";
    for (let page = 0; page < 10; page++) {
      const data = (await graph(
        `${account}/message_templates?limit=100&fields=name,language,status,category,components${after ? `&after=${encodeURIComponent(after)}` : ""}`,
      )) as { paging?: { next?: string; cursors?: { after?: string } } };
      templates.push(...metaTemplates(data));
      if (!data.paging?.next) return { ok: true, templates };
      after = data.paging.cursors?.after ?? "";
      if (!after) break;
    }
    return { ok: false, error: "Meta template list is incomplete." };
  } catch {
    return { ok: false, error: "Could not fetch Meta templates." };
  }
}

async function customerWindowOpen(to: string): Promise<boolean> {
  const client = getServiceSupabase();
  const from = readEnv("META_WHATSAPP_FROM");
  if (!client || !from) return false;
  const now = Date.now();
  const { data, error } = await client
    .from("whatsapp_messages")
    .select("sent_at")
    .eq("channel", "whatsapp")
    .eq("direction", "inbound")
    .eq("status", "received")
    .eq("from_number", to)
    .eq("to_number", from)
    .like("twilio_sid", "meta:%")
    .gte("sent_at", new Date(now - 24 * 60 * 60 * 1000).toISOString())
    .lte("sent_at", new Date(now).toISOString())
    .limit(1);
  return !error && Boolean(data?.length);
}

export async function sendMetaMessage(
  contact: string,
  payload: SendPayload,
): Promise<SendResult> {
  const to = contact.replace(/^whatsapp:/i, "");
  const phone = readEnv("META_WHATSAPP_PHONE_NUMBER_ID");
  const from = readEnv("META_WHATSAPP_FROM");
  const account = readEnv("META_WHATSAPP_BUSINESS_ACCOUNT_ID");
  if (
    !graphBase() ||
    !/^\d+$/.test(phone ?? "") ||
    !/^\d+$/.test(account ?? "") ||
    !/^\+[1-9]\d{6,14}$/.test(from ?? "") ||
    !metaRecipientAllowed(to)
  )
    return {
      ok: false,
      submission: "not_submitted",
      error: "Meta sending is not configured for this recipient.",
    };
  try {
    let body: string;
    let message: Record<string, unknown>;
    if (payload.kind === "text") {
      if (!payload.body.trim() || !(await customerWindowOpen(to)))
        return {
          ok: false,
          submission: "not_submitted",
          error:
            "Meta requires a recent inbound WhatsApp message before a text reply.",
        };
      body = payload.body;
      message = { type: "text", text: { body, preview_url: false } };
    } else {
      const available = await fetchMetaTemplates();
      const template = available.ok
        ? available.templates.find((t) => t.sid === payload.contentSid)
        : undefined;
      if (!template)
        return {
          ok: false,
          submission: "not_submitted",
          error: "Meta utility template is unavailable.",
        };
      if (hasFixedQuiboLink(template.body))
        return {
          ok: false,
          submission: "not_submitted",
          error: "WhatsApp template has an untrackable fixed Quibo link.",
        };
      const keys = Object.keys(template.variables);
      if (
        keys.length !== Object.keys(payload.variables).length ||
        keys.some(
          (key) =>
            typeof payload.variables[key] !== "string" ||
            !payload.variables[key].trim(),
        )
      )
        return {
          ok: false,
          submission: "not_submitted",
          error: "Meta template variables do not match.",
        };
      body = renderTemplateBody(template.body, payload.variables);
      const components: Record<string, unknown>[] = [];
      if (template.headerImage) {
        // Only the configured intake may use our fixed public CIS guide image.
        // Provider sample handles are for template approval, never send-time media.
        if (template.sid !== readEnv("META_WHATSAPP_INTAKE_TEMPLATE"))
          return {
            ok: false,
            submission: "not_submitted",
            error: "Meta image template is not configured.",
          };
        const image = new URL(
          "/whatsapp/what-to-send.png",
          readEnv("BASE_URL"),
        );
        if (image.protocol !== "https:")
          return {
            ok: false,
            submission: "not_submitted",
            error: "Meta intake image requires HTTPS.",
          };
        components.push({
          type: "header",
          parameters: [{ type: "image", image: { link: image.href } }],
        });
      }
      if (template.bodyVariableKeys.length)
        components.push({
          type: "body",
          parameters: template.bodyVariableKeys.map((key) => ({
            type: "text",
            text: payload.variables[key],
          })),
        });
      if (template.urlButtonPrefix) {
        // Meta owns the fixed prefix; the send supplies only the private URL suffix.
        const link =
          payload.variables[String(template.bodyVariableKeys.length + 1)];
        let suffix: string;
        try {
          const parsed = new URL(link);
          const expected = new URL(template.urlButtonPrefix);
          if (
            parsed.origin !== expected.origin ||
            !link.startsWith(template.urlButtonPrefix)
          )
            throw new Error("Unexpected button URL.");
          suffix = link.slice(template.urlButtonPrefix.length);
          if (!suffix || suffix.startsWith("/") || suffix.includes(".."))
            throw new Error("Invalid button URL suffix.");
        } catch {
          return {
            ok: false,
            submission: "not_submitted",
            error: "Meta template button URL does not match the app origin.",
          };
        }
        components.push({
          type: "button",
          sub_type: "url",
          index: "0",
          parameters: [{ type: "text", text: suffix }],
        });
      }
      message = {
        type: "template",
        template: {
          name: template.name,
          language: { code: template.language },
          ...(components.length ? { components } : {}),
        },
      };
    }
    const result = (await graph(`${phone}/messages`, {
      messaging_product: "whatsapp",
      // One phone can carry several billing accounts. Never let Meta select Twilio's.
      messaging_account_id: account,
      recipient_type: "individual",
      to: to.slice(1),
      ...message,
    })) as { messages?: { id?: string }[] };
    const id = result.messages?.[0]?.id;
    if (!id?.startsWith("wamid."))
      return { ok: false, error: "Meta returned no message identifier." };
    // The legacy column is an opaque, unique provider ID. Prefixes keep old Twilio history intact.
    return { ok: true, sid: `meta:${id}`, status: "accepted", body };
  } catch {
    return { ok: false, error: "Meta request failed." };
  }
}

export async function verifyMetaSignature(
  raw: Uint8Array,
  signature: string | null,
  secret: string,
): Promise<boolean> {
  if (!secret || !/^sha256=[a-f0-9]{64}$/.test(signature ?? "")) return false;
  const bytes = Uint8Array.from(
    (signature as string).slice(7).match(/../g) ?? [],
    (s) => Number.parseInt(s, 16),
  );
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify(
    "HMAC",
    key,
    bytes,
    raw as Uint8Array<ArrayBuffer>,
  );
}
