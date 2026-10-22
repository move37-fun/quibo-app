/**
 * Cell value formatting for the admin data tables, driven by each column's
 * `kind`. Extracted from the old server DataTable so the client TanStack table
 * (components/admin/DataTableClient.tsx) can reuse it. Everything here is
 * client-safe (Intl, Badge, Link, statusStyle).
 *
 * `plainCellText` returns the same value as a plain string — used to measure a
 * column's natural width for the double-click-to-fit behaviour.
 */

import Link from "next/link";
import { FileLink } from "@/components/admin/FileLink";
import { Badge } from "@/components/ui/badge";
import { tradeLabel } from "@/config/capture-trades";
import { statusStyle } from "@/lib/admin/status";
import type { ColumnKind } from "@/lib/admin/tables";

// Pin the timezone so server (UTC) and client (local) format identically —
// otherwise datetime cells hydrate with mismatched text. UK product → London.
const dateFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "2-digit",
  month: "short",
  year: "numeric",
});
const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function shortId(value: string): string {
  return value.length > 10 ? `${value.slice(0, 8)}…` : value;
}

/** Format one cell value for display; returns a React node. */
export function formatCell(
  kind: ColumnKind | undefined,
  value: unknown,
): React.ReactNode {
  if (value === null || value === undefined || value === "") {
    return <span className="text-muted-foreground">–</span>;
  }
  switch (kind) {
    case "trade":
      return tradeLabel(String(value));
    case "contact-attachments":
      return Array.isArray(value) && value.length ? (
        <div className="flex flex-col gap-2">
          {value.map((file) => (
            <FileLink
              key={file.path}
              bucket="contact-documents"
              path={file.path}
              name={file.name}
              appearance="link"
            />
          ))}
        </div>
      ) : (
        <span className="text-muted-foreground">–</span>
      );
    case "list":
      // An EMPTY array is not "no value" — it reaches the guard above as a
      // truthy [], so it lands here and must render as the em dash a reader
      // expects rather than as blank space.
      return Array.isArray(value) && value.length > 0 ? (
        value.join(", ")
      ) : (
        <span className="text-muted-foreground">–</span>
      );
    case "date":
      return dateFmt.format(new Date(String(value)));
    case "datetime":
      return dateTimeFmt.format(new Date(String(value)));
    case "bool":
      return (
        <Badge variant={value ? "default" : "secondary"}>
          {value ? "Yes" : "No"}
        </Badge>
      );
    case "status": {
      // Tokenised variant + lucide icon (see lib/admin/status.ts).
      const s = statusStyle(value);
      const Icon = s.icon;
      return (
        <Badge variant={s.variant}>
          <Icon />
          {s.label}
        </Badge>
      );
    }
    case "money-pence": {
      const pence = Number(value);
      return Number.isFinite(pence)
        ? `£${(pence / 100).toFixed(2)}`
        : String(value);
    }
    case "number":
      return String(value);
    case "id":
    case "token":
      return (
        <span className="font-mono text-xs">{shortId(String(value))}</span>
      );
    case "lead-ref":
      return (
        <Link
          href={`/admin/leads/${String(value)}`}
          className="font-mono text-xs underline underline-offset-2"
          // Let the row's own click-through win for this cell's target (same lead).
          onClick={(e) => e.stopPropagation()}
        >
          {shortId(String(value))}
        </Link>
      );
    default:
      return String(value);
  }
}

/** Plain-text rendering of a cell value — used to measure natural column width. */
export function plainCellText(
  kind: ColumnKind | undefined,
  value: unknown,
): string {
  if (value === null || value === undefined || value === "") return "–";
  switch (kind) {
    case "trade":
      return tradeLabel(String(value));
    case "contact-attachments":
      return Array.isArray(value) && value.length
        ? value.map((file) => file.name).join(", ")
        : "–";
    case "date":
      return dateFmt.format(new Date(String(value)));
    case "datetime":
      return dateTimeFmt.format(new Date(String(value)));
    case "bool":
      return value ? "Yes" : "No";
    case "status":
      return String(statusStyle(value).label);
    case "money-pence": {
      const pence = Number(value);
      return Number.isFinite(pence)
        ? `£${(pence / 100).toFixed(2)}`
        : String(value);
    }
    case "id":
    case "token":
    case "lead-ref":
      return shortId(String(value));
    default:
      return String(value);
  }
}
