/**
 * Admin overview — a row of count tiles per operational table. Each count is
 * guarded so a not-yet-migrated table (e.g. whatsapp_messages before backfill)
 * shows "—" rather than crashing the page.
 */

import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { countRows } from "@/lib/admin/data";

export const dynamic = "force-dynamic";

const TILES: { label: string; table: string; href?: string }[] = [
  { label: "Leads", table: "leads", href: "/admin/leads" },
  {
    label: "CIS documents",
    table: "cis_documents",
    href: "/admin/cis-documents",
  },
  {
    label: "Bank statements",
    table: "bank_statement_uploads",
    href: "/admin/bank-statements",
  },
  { label: "Payments", table: "payments", href: "/admin/payments" },
  {
    label: "Declarations",
    table: "return_declarations",
    href: "/admin/return-declarations",
  },
  {
    label: "Contact enquiries",
    table: "contact_enquiries",
    href: "/admin/contact-enquiries",
  },
  { label: "WhatsApp messages", table: "whatsapp_messages" },
];

async function safeCount(table: string): Promise<number | null> {
  try {
    return await countRows(table);
  } catch {
    return null;
  }
}

export default async function AdminOverviewPage() {
  const counts = await Promise.all(TILES.map((t) => safeCount(t.table)));

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Overview</h1>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {TILES.map((tile, i) => {
          const count = counts[i];
          // The list key lives on the returned Link/div wrapper below, not on this
          // intermediate Card fragment.
          const body = (
            // biome-ignore lint/correctness/useJsxKeyInIterable: key is on the wrapper element
            <Card className="h-full">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  {tile.label}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-semibold tabular-nums">
                  {count === null ? "—" : count}
                </p>
              </CardContent>
            </Card>
          );
          return tile.href ? (
            <Link key={tile.table} href={tile.href} className="block">
              {body}
            </Link>
          ) : (
            <div key={tile.table}>{body}</div>
          );
        })}
      </div>
    </div>
  );
}
