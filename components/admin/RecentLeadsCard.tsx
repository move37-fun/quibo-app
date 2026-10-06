"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCell } from "@/lib/admin/format-cell";
import type { RecentLead } from "@/lib/admin/overview";

export function RecentLeadsCard({ leads }: { leads: RecentLead[] }) {
  const router = useRouter();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Recent leads</CardTitle>
      </CardHeader>
      <CardContent>
        {leads.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No leads yet.
          </p>
        ) : (
          <Table className="min-w-[640px]">
            <TableHeader>
              <TableRow>
                <TableHead>Lead</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Captured</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {leads.slice(0, 5).map((lead) => (
                <TableRow
                  key={lead.id}
                  className="cursor-pointer"
                  role="link"
                  tabIndex={0}
                  aria-label={`View ${lead.name || "unnamed lead"}`}
                  onClick={() => router.push(`/admin/leads/${lead.id}`)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      router.push(`/admin/leads/${lead.id}`);
                    }
                  }}
                >
                  <TableCell>
                    <span className="font-medium">
                      {lead.name || "Unnamed lead"}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="block">{lead.email || "–"}</span>
                    {lead.mobile && (
                      <span className="block text-xs text-muted-foreground">
                        {lead.mobile}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatCell("datetime", lead.created_at)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      <CardFooter className="justify-end">
        <Button variant="outline" render={<Link href="/admin/leads" />}>
          View all leads
          <ArrowRight aria-hidden="true" />
        </Button>
      </CardFooter>
    </Card>
  );
}
