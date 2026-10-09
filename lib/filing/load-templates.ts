/**
 * Reads the official HMRC PDF templates at request time from Cloudflare ASSETS, or from
 * Next's public-file route during local development (see public/hmrc/README.md). Kept OUT of the pure
 * generator (lib/filing/sa103s-pdf.ts) so that module stays deterministic and testable; the
 * bytes are passed in. Large binaries are served as static assets, never inlined into the
 * Worker bundle.
 */

import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  SA100_TEMPLATE_PATH,
  SA103S_TEMPLATE_PATH,
  SA110_TEMPLATE_PATH,
} from "@/config/hmrc-pdf-layout";
import { canonicalTaxYear } from "@/config/live-questions";
import { RETAINED_RETURN_TEMPLATES } from "@/config/return-template-archive";
import { SA110_BOXES_SIGNED_OFF } from "@/config/sa110-boxes";
import type { FilingTemplates } from "@/lib/filing/sa103s-pdf";

/** Minimal shape of the Cloudflare ASSETS Fetcher binding (typed in the generated env). */
interface AssetsFetcher {
  fetch: (input: Request | string | URL) => Promise<Response>;
}

/** Fetch one public template through Next on local development addresses. */
async function readAsset(
  path: string,
  request: Request,
  assets: AssetsFetcher,
): Promise<Uint8Array> {
  const requestUrl = new URL(request.url);
  // Wrangler's ASSETS proxy can return 500 under `next dev` even while Next
  // serves the same public file normally. Next rewrites the request origin to
  // its bind address, including 0.0.0.0. Resolve that address to loopback only
  // in development; Workers continue to use ASSETS.
  const localDev =
    process.env.NODE_ENV === "development" &&
    ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(
      requestUrl.hostname,
    );
  const assetUrl = new URL(path, requestUrl);
  if (localDev && assetUrl.hostname === "0.0.0.0") {
    assetUrl.hostname = "127.0.0.1";
  }
  const res = localDev ? await fetch(assetUrl) : await assets.fetch(assetUrl);
  if (!res.ok) throw new Error(`Template fetch ${path} -> ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * Load both official templates for the current request. Throws if the ASSETS binding is
 * unavailable (e.g. outside the Worker runtime) or an asset is missing — callers turn that
 * into a 500 rather than leaking internals.
 */
export async function loadFilingTemplates(
  request: Request,
  retainedTaxYear?: string,
): Promise<FilingTemplates> {
  const retained = retainedTaxYear
    ? RETAINED_RETURN_TEMPLATES[canonicalTaxYear(retainedTaxYear) ?? ""]
    : undefined;
  if (retainedTaxYear && !retained) throw new Error("unsupported_form_year");
  const { env } = getCloudflareContext();
  const assets = (env as unknown as { ASSETS?: AssetsFetcher }).ASSETS;
  if (!assets) throw new Error("ASSETS binding unavailable");

  // SA110 is read only when its gate is open. Fetching it unconditionally would cost an ASSETS
  // round trip on every prepared return for pages that are then discarded — and would make a
  // missing SA110 asset break the whole flow rather than just the page it belongs to.
  const [sa100, sa103s, sa110] = await Promise.all([
    readAsset(retained?.sa100 ?? SA100_TEMPLATE_PATH, request, assets),
    readAsset(retained?.sa103s ?? SA103S_TEMPLATE_PATH, request, assets),
    !retained && SA110_BOXES_SIGNED_OFF
      ? readAsset(SA110_TEMPLATE_PATH, request, assets)
      : Promise.resolve(undefined),
  ]);
  return { sa100, sa103s, ...(sa110 ? { sa110 } : {}) };
}
