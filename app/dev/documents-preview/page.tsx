import { notFound } from "next/navigation";
import { DocumentsPreview } from "./preview";

export const dynamic = "force-dynamic";

/** Synthetic Documents preview, available only on the local development server. */
export default function DocumentsPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <DocumentsPreview />;
}
