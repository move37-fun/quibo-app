/**
 * Reads the official HMRC PDF templates at request time from the Cloudflare ASSETS binding
 * (the files committed under public/hmrc — see public/hmrc/README.md). Kept OUT of the pure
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
import { SA110_BOXES_SIGNED_OFF } from "@/config/sa110-boxes";
import type { FilingTemplates } from "@/lib/filing/sa103s-pdf";

/** Minimal shape of the Cloudflare ASSETS Fetcher binding (typed in the generated env). */
interface AssetsFetcher {
  fetch: (input: Request | string | URL) => Promise<Response>;
}

/** Fetch one asset's bytes via the ASSETS binding, resolving its path against the request. */
async function readAsset(
  path: string,
  request: Request,
  assets: AssetsFetcher,
): Promise<Uint8Array> {
  const res = await assets.fetch(new URL(path, request.url));
  if (!res.ok) throw new Error(`ASSETS fetch ${path} -> ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * Load both official templates for the current request. Throws if the ASSETS binding is
 * unavailable (e.g. outside the Worker runtime) or an asset is missing — callers turn that
 * into a 500 rather than leaking internals.
 */
export async function loadFilingTemplates(
  request: Request,
): Promise<FilingTemplates> {
  const { env } = getCloudflareContext();
  const assets = (env as unknown as { ASSETS?: AssetsFetcher }).ASSETS;
  if (!assets) throw new Error("ASSETS binding unavailable");

  // SA110 is read only when its gate is open. Fetching it unconditionally would cost an ASSETS
  // round trip on every prepared return for pages that are then discarded — and would make a
  // missing SA110 asset break the whole flow rather than just the page it belongs to.
  const [sa100, sa103s, sa110] = await Promise.all([
    readAsset(SA100_TEMPLATE_PATH, request, assets),
    readAsset(SA103S_TEMPLATE_PATH, request, assets),
    SA110_BOXES_SIGNED_OFF
      ? readAsset(SA110_TEMPLATE_PATH, request, assets)
      : Promise.resolve(undefined),
  ]);
  return { sa100, sa103s, ...(sa110 ? { sa110 } : {}) };
}
