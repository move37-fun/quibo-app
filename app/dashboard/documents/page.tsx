import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { SupportDialog } from "@/components/contact/SupportDialog";
import { CaseDocuments } from "@/components/dashboard/CaseDocuments";
import { DashboardDocumentsUpload } from "@/components/dashboard/DashboardDocumentsUpload";
import { JourneyRail } from "@/components/journey/JourneyRail";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { requireCustomerSession } from "@/lib/auth/customer-session";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { loadCaseDocuments } from "@/lib/dashboard/documents";
import { recordStationVisit } from "@/lib/events/station-visit";
import {
  journeyStationsFrom,
  positionFromArtifacts,
} from "@/lib/journey/stations";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { redirectPaidCase } from "@/lib/upload/paid-case";

export const dynamic = "force-dynamic";

export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{ case?: string }>;
}) {
  if (!CUSTOMER_DASHBOARD_ENABLED || !EXPENSE_TAXONOMY_SIGNED_OFF) notFound();
  const profile = await requireCustomerSession();
  const cases = profile.email ? await findAdoptableCases(profile.email) : [];
  const { case: requested } = await searchParams;
  const selected = cases.find((entry) => entry.leadId === requested);
  if (!selected) redirect("/dashboard");

  const leadId = selected.leadId;
  await redirectPaidCase(
    leadId,
    `/dashboard/return?case=${encodeURIComponent(leadId)}`,
  );
  const [documents, artifacts, authorization] = await Promise.all([
    loadCaseDocuments(leadId),
    loadCaseArtefacts(leadId),
    getAuthorizationStore().latestForLead(leadId),
  ]);
  await recordStationVisit(leadId, "documents");
  const stations = artifacts
    ? journeyStationsFrom(
        { kind: "known", artifacts },
        positionFromArtifacts(artifacts),
        {
          stepped: true,
          formReachable: PAPER_POST_FLOW_ENABLED,
          here: "documents",
          nav: { kind: "session", leadId, here: "documents" },
        },
      )
    : null;

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 p-6">
      {stations && <JourneyRail stations={stations} />}
      <header className="space-y-2">
        <h1 className="text-3xl font-bold">Your documents</h1>
        <p className="text-muted-foreground text-sm">
          Add statements for this return. You can come back to add more later.
        </p>
        <SupportDialog entryPoint="step-header" />
      </header>
      <CaseDocuments
        leadId={leadId}
        documents={documents}
        allowRemoval={!authorization}
      />
      {authorization ? (
        <Alert role="note">
          <AlertDescription>
            Your return has been authorised. Its documents can no longer be
            changed.
          </AlertDescription>
        </Alert>
      ) : (
        <DashboardDocumentsUpload
          leadId={leadId}
          bankStatementsReceived={documents.statements.length > 0}
          cisStatementsReceived={documents.cis.length > 0}
        />
      )}
      <Button
        render={
          <Link
            href={`/dashboard/questions?case=${encodeURIComponent(leadId)}`}
          />
        }
      >
        Continue to Questions
      </Button>
    </main>
  );
}
