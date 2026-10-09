import { notFound } from "next/navigation";
import { ReturnPreviewFixture } from "./preview";

export const dynamic = "force-dynamic";

/** Local-only fixture. Never available in a production or staging build. */
export default async function ReturnPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{
    revisionMode?: string;
    revision?: string;
    lostResponse?: string;
  }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const query = await searchParams;
  const mode = query.revision ? "published" : query.revisionMode;
  const revisionMode =
    mode === "original" ||
    mode === "draft" ||
    mode === "filed" ||
    mode === "published"
      ? mode
      : undefined;
  return (
    <ReturnPreviewFixture
      revisionMode={revisionMode}
      lostResponse={query.lostResponse === "true"}
    />
  );
}
