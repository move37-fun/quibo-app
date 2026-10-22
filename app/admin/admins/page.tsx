/**
 * Users — list current profiles, invite/promote new admins (self-serve), promote or
 * revoke an existing profile's admin access per row, and mint a sign-in link for a
 * colleague whose login email never arrived.
 *
 * The two lockout guards are computed here only to disable the role control and say why;
 * setProfileRole enforces them server-side regardless (see lib/admin/role-change.ts).
 */

import { UsersRound } from "lucide-react";
import { InviteAdminForm } from "@/components/admin/InviteAdminForm";
import { PageHeader } from "@/components/admin/PageHeader";
import { UsersTable } from "@/components/admin/UsersTable";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ADMIN_ROLE, type AppRole } from "@/config/admin";
import { listProfiles } from "@/lib/admin/admins";
import { requireAdmin } from "@/lib/admin/session";

export const dynamic = "force-dynamic";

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
  if (profileId === actorId) return "You: ask another admin";
  if (adminCount <= 1) return "Last admin";
  return null;
}

export default async function UsersPage() {
  const [session, profiles] = await Promise.all([
    requireAdmin(),
    listProfiles(),
  ]);
  const adminCount = profiles.filter((p) => p.role === ADMIN_ROLE).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users"
        description="View all app users and manage administrator access."
        icon={UsersRound}
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Invite an admin</CardTitle>
        </CardHeader>
        <CardContent>
          <InviteAdminForm />
        </CardContent>
      </Card>

      <UsersTable
        users={profiles.map((profile) => ({
          id: profile.id,
          display_name: profile.display_name,
          email: profile.email,
          role: profile.role as AppRole,
          created_at: profile.created_at,
          disabledReason: disabledReasonFor(
            profile.id,
            profile.role as AppRole,
            session.profile.id,
            adminCount,
          ),
        }))}
      />
    </div>
  );
}
