import { notFound } from "next/navigation";
import { CaseReturnPage } from "@/components/case-journey/CaseReturnPage";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { sessionJourneyContext } from "@/lib/journey/case-context";
export const dynamic = "force-dynamic";
/** Account ownership is checked before entering the shared return pipeline. */
export default async function PreparedReturnPage({
  searchParams,
}: {
  searchParams: Promise<{ case?: string; revision?: string }>;
}) {
  if (!PAPER_POST_FLOW_ENABLED) notFound();
  const query = await searchParams;
  const context = await sessionJourneyContext(query.case);
  return CaseReturnPage({
    context,
    ownership: context.ownership,
    revisionSelector: query.revision,
  });
}
