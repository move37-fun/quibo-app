/**
 * Admins — list current profiles, invite/promote new admins (self-serve), promote or
 * revoke an existing profile's admin access per row, and mint a sign-in link for a
 * colleague whose login email never arrived.
 *
 * The two lockout guards are computed here only to disable the role control and say why;
 * setProfileRole enforces them server-side regardless (see lib/admin/role-change.ts).
 */

import { ShieldCheck } from "lucide-react";
import { InviteAdminForm } from "@/components/admin/InviteAdminForm";
import { LoginLinkButton } from "@/components/admin/LoginLinkButton";
import { PageHeader } from "@/components/admin/PageHeader";
import { RoleActionButton } from "@/components/admin/RoleActionButton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ADMIN_ROLE, type AppRole } from "@/config/admin";
import { listProfiles } from "@/lib/admin/admins";
import { displayNameFor } from "@/lib/admin/display-name";
import { requireAdmin } from "@/lib/admin/session";

export const dynamic = "force-dynamic";

const dtFmt = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

/** Why this row's role can't be changed, or null when it can. */
function disabledReasonFor(
  profileId: string,
  role: AppRole,
  actorId: string,
  adminCount: number,
): string | null {
  if (role !== ADMIN_ROLE) return null; // promoting is always allowed
  // Same precedence as the server guard: self-demotion is reported before
  // last-admin, so an admin who is both gets the more actionable message.
  if (profileId === actorId) return "You — ask another admin";
  if (adminCount <= 1) return "Last admin";
  return null;
}

export default async function AdminsPage() {
  const [session, profiles] = await Promise.all([
    requireAdmin(),
    listProfiles(),
  ]);
  const adminCount = profiles.filter((p) => p.role === ADMIN_ROLE).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admins"
        description="Who can reach the dashboard. Invites collect an email only — names are self-serve."
        icon={ShieldCheck}
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Invite</CardTitle>
        </CardHeader>
        <CardContent>
          <InviteAdminForm />
        </CardContent>
      </Card>

      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              {/* Name and Email both: this is the page where invites and role
                  changes are made by email address, so the account must stay
                  identifiable even once everyone has a display name. */}
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Joined</TableHead>
              <TableHead className="text-right">Access</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {profiles.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="text-center text-muted-foreground"
                >
                  No profiles yet.
                </TableCell>
              </TableRow>
            ) : (
              profiles.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">
                    {displayNameFor(p)}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {p.email ?? "—"}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={p.role === "admin" ? "default" : "secondary"}
                    >
                      {p.role}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {p.created_at ? dtFmt.format(new Date(p.created_at)) : "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    {/* Two controls in one cell: they wrap rather than widen, because the
                        login-link control expands into a URL field once minted. */}
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <LoginLinkButton profileId={p.id} />
                      <RoleActionButton
                        profileId={p.id}
                        currentRole={p.role as AppRole}
                        disabledReason={disabledReasonFor(
                          p.id,
                          p.role as AppRole,
                          session.profile.id,
                          adminCount,
                        )}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
