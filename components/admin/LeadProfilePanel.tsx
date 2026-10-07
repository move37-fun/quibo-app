/** Compact lead identity panel for the detail page's left column. */

import { ArrowLeft, FileText, Mail, Phone, ReceiptText } from "lucide-react";
import Link from "next/link";
import { LeadContactLink } from "@/components/admin/LeadContactLink";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";

interface LeadProfilePanelProps {
  name: string | null;
  email: string | null;
  mobile: string | null;
  trade: string | null;
  captured: string;
  documentCount: number;
  declarationCount: number;
}

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function LeadProfilePanel({
  name,
  email,
  mobile,
  trade,
  captured,
  documentCount,
  declarationCount,
}: LeadProfilePanelProps) {
  const displayName = name?.trim() || "Unnamed lead";
  return (
    <Card>
      <CardContent className="space-y-5">
        <div className="flex flex-col items-center text-center">
          <Avatar className="size-20">
            <AvatarFallback className="bg-primary/15 text-xl font-semibold text-primary">
              {initials(displayName)}
            </AvatarFallback>
          </Avatar>
          <h2 className="mt-3 text-lg font-semibold">{displayName}</h2>
          {trade && (
            <Badge variant="secondary" className="mt-2">
              {trade}
            </Badge>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg border bg-muted/40 p-3 text-center">
            <FileText
              aria-hidden="true"
              className="mx-auto mb-1 size-4 text-primary"
            />
            <p className="text-lg font-semibold tabular-nums">
              {documentCount}
            </p>
            <p className="text-xs text-muted-foreground">Document batches</p>
          </div>
          <div className="rounded-lg border bg-muted/40 p-3 text-center">
            <ReceiptText
              aria-hidden="true"
              className="mx-auto mb-1 size-4 text-primary"
            />
            <p className="text-lg font-semibold tabular-nums">
              {declarationCount}
            </p>
            <p className="text-xs text-muted-foreground">Declarations</p>
          </div>
        </div>

        <div className="space-y-3 text-sm">
          <h3 className="font-semibold">Contact details</h3>
          <Separator />
          <div className="flex items-start gap-2">
            <Mail
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
            {email ? (
              <LeadContactLink
                label="Email address"
                value={email}
                href={`mailto:${email}`}
              />
            ) : (
              <span className="text-muted-foreground">No email</span>
            )}
          </div>
          <div className="flex items-start gap-2">
            <Phone
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
            {mobile ? (
              <LeadContactLink
                label="Phone number"
                value={mobile}
                href={`tel:${mobile}`}
              />
            ) : (
              <span className="text-muted-foreground">No mobile</span>
            )}
          </div>
          <div className="flex justify-between gap-3 text-muted-foreground">
            <span>Captured</span>
            <span className="text-right text-foreground">{captured}</span>
          </div>
        </div>

        <Button
          variant="outline"
          className="w-full"
          render={<Link href="/admin/leads" />}
        >
          <ArrowLeft aria-hidden="true" />
          All leads
        </Button>
      </CardContent>
    </Card>
  );
}
