import type { CaseOwnership } from "@/lib/upload/case-ownership";
export async function downloadReturnPdf(
  ownership: CaseOwnership,
  revisionId?: string,
): Promise<void> {
  const response = await fetch("/api/prepared-return?format=pdf", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ownership, ...(revisionId ? { revisionId } : {}) }),
  });
  if (!response.ok) throw new Error("pdf_unavailable");
  const url = URL.createObjectURL(await response.blob());
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = revisionId
      ? "revised-tax-return.pdf"
      : "prepared-tax-return.pdf";
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
