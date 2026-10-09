import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { specimenPreviewStatementFiles } from "@/lib/expense-form/specimen-fixture";

export const dynamic = "force-dynamic";

/** Serve only committed fictional source files, and only from the local dev server. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ index: string }> },
) {
  if (process.env.NODE_ENV !== "development")
    return new Response(null, { status: 404 });
  const { index } = await params;
  if (!/^(0|[1-9]\d*)$/.test(index)) return new Response(null, { status: 404 });
  const file = specimenPreviewStatementFiles()[Number(index)];
  if (
    !file ||
    !(
      (file.startsWith("bank/statement-") && file.endsWith(".pdf")) ||
      file === "preview/excluded-samples.txt"
    )
  )
    return new Response(null, { status: 404 });
  const source =
    file === "preview/excluded-samples.txt"
      ? join(
          process.cwd(),
          "test/fixtures/questions-preview",
          "excluded-samples.txt",
        )
      : join(process.cwd(), "test/fixtures/rich-specimen", file);
  const contents = readFileSync(source);
  return new Response(new Uint8Array(contents), {
    headers: {
      "Content-Type": file.endsWith(".pdf")
        ? "application/pdf"
        : "text/plain; charset=utf-8",
      "Content-Disposition": `inline; filename="${basename(file)}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
