import { ArrowUpRight, Files, MessagesSquare, ReceiptText } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { Overview } from "@/lib/admin/overview";

const ACTIVITY_GROUPS = [
  {
    id: "documents",
    title: "Documents",
    icon: Files,
    metrics: [
      { key: "cis_files", label: "CIS documents", detail: "Files received" },
      {
        key: "statement_batches",
        label: "Statement uploads",
        detail: "Bank and card batches",
      },
    ],
    links: [{ label: "View documents", href: "/admin/documents" }],
  },
  {
    id: "filing",
    title: "Filing",
    icon: ReceiptText,
    metrics: [
      { key: "payments", label: "Payments", detail: "Payment records" },
      {
        key: "return_declarations",
        label: "Declarations",
        detail: "Saved declarations",
      },
    ],
    links: [
      { label: "View payments", href: "/admin/payments" },
      { label: "View declarations", href: "/admin/return-declarations" },
    ],
  },
  {
    id: "contact",
    title: "Customer contact",
    icon: MessagesSquare,
    metrics: [
      {
        key: "contact_enquiries",
        label: "Contact enquiries",
        detail: "Website messages",
      },
      {
        key: "whatsapp_messages",
        label: "Messages",
        detail: "WhatsApp and SMS",
      },
    ],
    links: [
      { label: "View enquiries", href: "/admin/contact-enquiries" },
      { label: "Open messaging", href: "/admin/whatsapp" },
    ],
  },
] as const;

/** Group existing overview counts into summaries; navigation stays separate from the statistics. */
export function OverviewActivityCards({
  counts,
}: {
  counts: Overview["counts"];
}) {
  return (
    <section aria-labelledby="overview-activity-title" className="space-y-4">
      <div className="space-y-1">
        <h2 id="overview-activity-title" className="text-base font-semibold">
          Activity overview
        </h2>
        <p className="text-sm text-muted-foreground">
          Record totals across documents, filing and customer contact.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {ACTIVITY_GROUPS.map(({ id, title, icon: Icon, metrics, links }) => (
          <Card
            key={id}
            role="group"
            aria-labelledby={`overview-activity-${id}`}
          >
            <CardHeader className="flex flex-row items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <CardTitle>
                <h3 id={`overview-activity-${id}`}>{title}</h3>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex-1">
              <dl className="grid grid-cols-2 gap-4">
                {metrics.map(({ key, label, detail }) => (
                  <div
                    key={key}
                    className="min-w-0 space-y-2 first:border-r first:border-border first:pr-4"
                  >
                    <dt className="text-xs font-medium text-muted-foreground">
                      {label}
                    </dt>
                    <dd className="space-y-1">
                      <span className="flex min-h-9 items-center text-3xl font-semibold tracking-tight tabular-nums">
                        {counts[key] === null ? (
                          <span className="text-sm font-medium text-muted-foreground">
                            Unavailable
                          </span>
                        ) : (
                          counts[key].toLocaleString("en-GB")
                        )}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {detail}
                      </span>
                    </dd>
                  </div>
                ))}
              </dl>
            </CardContent>
            <CardFooter className="flex-wrap gap-1 px-2 py-2">
              {links.map(({ label, href }) => (
                <Button
                  key={href}
                  variant="ghost"
                  size="sm"
                  render={<Link href={href} />}
                >
                  {label}
                  <ArrowUpRight aria-hidden="true" />
                </Button>
              ))}
            </CardFooter>
          </Card>
        ))}
      </div>
    </section>
  );
}
