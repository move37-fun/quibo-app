/** Evidence captured with a lead, independent of import execution bookkeeping. */
export interface ConsentProvenance {
  statement: string | null;
  statementSource: string;
  privacyNoticeUrl: string | null;
  formId: string | null;
  formName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  channel: string;
  whatsappNamedInConsent: boolean | null;
  configVersion: string | null;
}
