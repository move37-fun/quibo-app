import { StatementUploadForm } from "@/components/bank-statements/StatementUploadForm";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

/**
 * The signed-in customer's own upload surface.
 *
 * THE BREAK THIS CLOSES: no /dashboard page mounted `StatementUploadForm` in any
 * form. The only two doors were the calculator's anonymous session — which a
 * returning visitor no longer has — and a staff-minted token link. So a subbie
 * could create an account and then had nowhere to send anything, which broke the
 * self-serve journey at its second step.
 *
 * ALWAYS RENDERED, never gated on "have they uploaded yet". Batches are
 * explicitly many-per-lead (one per bank account), so there is no completed
 * state to hide this behind — and hiding it after the first upload is exactly
 * how a subbie with a second account ends up unable to send it.
 *
 * Server component: it holds no state and reads no flag. The lead id it passes
 * is one `/dashboard` already resolved for this session via `findAdoptableCases`,
 * and the route re-checks it anyway.
 */
export function CaseStatementUpload({ leadId }: { leadId: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Send us your bank statements</CardTitle>
        <CardDescription>
          They&apos;re how we find the expenses you can claim. Send several
          accounts together if you have them, and you can come back and add more
          whenever you need to.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/*
         * The `case` ownership proof: the signed-in session, not a secret. No
         * session id and no token — see StatementUploadOwnership.
         */}
        <StatementUploadForm ownership={{ kind: "case", leadId }} />
      </CardContent>
    </Card>
  );
}
