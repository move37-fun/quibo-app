import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { specimenPreviewStatementFiles } from "@/lib/expense-form/specimen-fixture";

export const dynamic = "force-dynamic";

/** Serve only the committed fictional PDFs, and only from the local dev server. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ index: string }> },
) {
  if (process.env.NODE_ENV !== "development")
    return new Response(null, { status: 404 });
  const { index } = await params;
  if (!/^(0|[1-9]\d*)$/.test(index)) return new Response(null, { status: 404 });
  const file = specimenPreviewStatementFiles()[Number(index)];
  if (!file?.startsWith("bank/statement-") || !file.endsWith(".pdf"))
    return new Response(null, { status: 404 });
  const pdf = readFileSync(
    join(process.cwd(), "test/fixtures/rich-specimen", file),
  );
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${basename(file)}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
