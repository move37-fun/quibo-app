import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { RETURN_REVISIONS_ENABLED } from "@/config/return-revisions";
import { authorizeRevisionEdit } from "@/lib/return-revisions/edit-guard";
import { resolveRevisionOwnership } from "@/lib/return-revisions/ownership";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { AmendReturnDialog } from "./AmendReturnDialog";
import { RevisionProvider } from "./RevisionContext";
export async function revisionQuestionsPage(
  proof: CaseOwnership,
  selector: string | undefined,
  render: (active: boolean) => Promise<ReactNode>,
): Promise<ReactNode> {
  if (!RETURN_REVISIONS_ENABLED && !selector) return render(false);
  const owner = await resolveRevisionOwnership(proof);
  if (!owner) {
    if (selector) notFound();
    return render(false);
  }
  const edit = await authorizeRevisionEdit(
    { leadId: owner.leadId, taxYear: owner.taxYear },
    selector,
  );
  if (edit.kind === "unpaid") return render(false);
  if (edit.kind === "error" && edit.code === "not_found") notFound();
  const active = edit.kind === "draft";
  const formHref =
    proof.kind === "token"
      ? `/upload/${encodeURIComponent(proof.token)}/return`
      : `/dashboard/return?case=${encodeURIComponent(proof.leadId)}`;
  return (
    <RevisionProvider
      revisionId={active ? edit.revisionId : null}
      editable={active}
      disableControls={false}
    >
      <Card className="mx-auto my-6 max-w-3xl rounded-3xl p-6">
        <h2 className="text-xl font-semibold">
          {active ? "Amendment draft" : "Paid return review"}
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {active
            ? "Saved edits do not replace your original or any confirmed version. Review the revised figures on the Form step before confirming."
            : "Your paid return is kept as confirmed. Open an amendment to change your answers. Revisions for this tax year are included in your purchase."}
        </p>
        <a href={formHref} className="text-sm underline">
          Open original return
        </a>
        {!active && <AmendReturnDialog ownership={proof} />}
      </Card>
      {await render(active)}
    </RevisionProvider>
  );
}
