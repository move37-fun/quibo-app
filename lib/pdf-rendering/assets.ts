import "server-only";
import { Buffer } from "node:buffer";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { PrintAssets } from "@/lib/filing/print-html";
import { readBoundedBody, withAbort } from "./limits";
import { RenderFailure } from "./profiles";

const recipe = {
  logo: {
    name: "brandmark.svg",
    mime: "image/svg+xml",
    sha256: "b871bad65aa2f267c0898f230e05418b6038d7c80239c91d12f87e83253998dd",
  },
  font: {
    name: "nunito.ttf",
    mime: "font/ttf",
    sha256: "bb55a5ca5c2042335b3991af27c4d0705d0ef41cac6164ac737fd8f2a1e85207",
  },
} as const;
/** Verify immutable asset bytes before including them in the historical recipe. */
export async function loadPrintAssets(
  request: Request,
  _profile: "gotenberg-v1",
): Promise<PrintAssets> {
  const origin = new URL(request.url);
  const local =
    process.env.NODE_ENV === "development" &&
    ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(origin.hostname);
  if (local && origin.hostname === "0.0.0.0") origin.hostname = "127.0.0.1";
  const assets = local
    ? null
    : (
        getCloudflareContext().env as unknown as {
          ASSETS?: { fetch(url: URL): Promise<Response> };
        }
      ).ASSETS;
  if (!local && !assets) throw new RenderFailure("not_configured");
  async function load(asset: (typeof recipe)[keyof typeof recipe]) {
    const url = new URL(`/pdf/gotenberg-v1/${asset.name}`, origin);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      if (!local && !assets) throw new RenderFailure("not_configured");
      const pending = local
        ? fetch(url, { redirect: "manual", signal: controller.signal })
        : assets
          ? assets.fetch(url)
          : Promise.reject(new RenderFailure("not_configured"));
      const response = await withAbort(pending, controller.signal);
      if (!response.ok) {
        void response.body?.cancel();
        throw new RenderFailure("not_configured");
      }
      bytes = await readBoundedBody(
        response.body,
        1024 * 1024,
        controller.signal,
      );
    } finally {
      clearTimeout(timer);
    }
    const hash = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    if (hash !== asset.sha256) throw new RenderFailure("profile_mismatch");
    return `data:${asset.mime};base64,${Buffer.from(bytes).toString("base64")}`;
  }
  const [logoDataUrl, fontDataUrl] = await Promise.all([
    load(recipe.logo),
    load(recipe.font),
  ]);
  return { logoDataUrl, fontDataUrl };
}
