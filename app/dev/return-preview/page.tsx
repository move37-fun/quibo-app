import { notFound } from "next/navigation";
import { ReturnPreviewFixture } from "./preview";

export const dynamic = "force-dynamic";

/** Local-only fixture. Never available in a production or staging build. */
export default function ReturnPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <ReturnPreviewFixture />;
}
