import type { ConsentProvenance } from "@/lib/leads/consent-provenance";

/** Consent evidence belongs to the lead, independently of any import process. */
export function LeadConsentEvidence({
  evidence,
}: {
  evidence: ConsentProvenance;
}) {
  const fields = [
    ["Channel", evidence.channel],
    ["Form", evidence.formName],
    ["Form id", evidence.formId],
    ["Campaign", evidence.campaignName],
    ["Campaign id", evidence.campaignId],
    [
      "WhatsApp named in consent",
      evidence.whatsappNamedInConsent === null
        ? "Not recorded"
        : evidence.whatsappNamedInConsent
          ? "Yes"
          : "No",
    ],
  ];
  return (
    <div className="space-y-4 border-t pt-4">
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="mt-1 break-words text-sm">{value || "–"}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-1">
        <p className="text-muted-foreground text-xs">
          Wording shown ({evidence.statementSource})
        </p>
        {evidence.statement ? (
          <blockquote className="bg-muted/50 rounded-md border p-3 text-sm">
            {evidence.statement}
          </blockquote>
        ) : (
          <p className="text-sm">
            The original consent wording was not recorded.
          </p>
        )}
      </div>
    </div>
  );
}
