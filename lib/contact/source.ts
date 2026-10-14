import { TRADES } from "@/config/trades";

const PUBLIC_PAGES = new Set([
  "about",
  "contact",
  "terms",
  "privacy",
  "cookie-policy",
  "login",
  "signup",
  "error-page-04",
]);
const JOURNEY_STEPS = new Set([
  "documents",
  "questions",
  "return",
  "cis",
  "bank",
  "review",
]);
const STATIC_CHILDREN: Record<string, ReadonlySet<string>> = {
  dashboard: new Set(["documents", "questions", "return", "security"]),
  admin: new Set([
    "contact-enquiries",
    "whatsapp",
    "admins",
    "profile",
    "leads",
    "bank-statements",
    "documents",
    "audit",
    "ai-testing",
    "payments",
    "ai-review",
    "return-declarations",
  ]),
  dev: new Set(["return-preview", "questions-preview", "admin-preview"]),
  login: new Set(["verify"]),
};

/** Keep page identity, never route credentials. Unknown routes are masked until reviewed. */
export function sanitizeSourcePage(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    [...value].some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  )
    return null;
  let parts: string[];
  try {
    parts = value
      .split(/[?#]/, 1)[0]
      .split("/")
      .filter(Boolean)
      .map(decodeURIComponent);
  } catch {
    return null;
  }
  const [root, child] = parts;
  if (!root) return "/";
  if (["upload", "estimate", "connect"].includes(root)) {
    if (root === "connect" && child === "result" && parts.length === 2)
      return "/connect/result";
    if (!child) return `/${root}`;
    const tail = parts
      .slice(2)
      .map((part) =>
        root === "upload" && JOURNEY_STEPS.has(part) ? part : "[page]",
      );
    return `/${[root, "[token]", ...tail].join("/")}`;
  }
  if (STATIC_CHILDREN[root]) {
    return `/${[root, ...parts.slice(1).map((part, index) => (index === 0 && STATIC_CHILDREN[root].has(part) ? part : "[id]"))].join("/")}`;
  }
  if (PUBLIC_PAGES.has(root) && parts.length === 1) return `/${root}`;
  if (TRADES.some((trade) => trade.slug === root)) {
    return `/${[root, ...parts.slice(1).map(() => "[town]")].join("/")}`;
  }
  return "/[page]";
}

/** Extensible placement identifier, deliberately too constrained to carry a URL. */
export function sanitizeEntryPoint(value: unknown): string | null {
  return typeof value === "string" &&
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value) &&
    value.length <= 64
    ? value
    : null;
}
