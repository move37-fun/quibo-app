import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { getCisDocumentStore } from "@/lib/cis-documents/store";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/** Keep existing Documents links working without recording a second station visit. */
export default async function LegacyCisStepPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!TOKEN_JOURNEY_STEPPED) notFound();

  const { token } = await params;
  const result = await getCisDocumentStore().resolveToken(token);
  if (result.status === "not_found") notFound();

  redirect(`/upload/${encodeURIComponent(token)}/documents`);
}
