/**
 * Your own profile — set the display name and avatar the rest of the dashboard
 * attributes you by. Reached from the sidebar account menu (ADMIN_NAV_ACCOUNT).
 *
 * Self-serve only: there is no target-user parameter here or in the PATCH route, so
 * the page can only ever edit the signed-in admin's row.
 */

import { UserRound } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { ProfileForm } from "@/components/admin/ProfileForm";
import { Card, CardContent } from "@/components/ui/card";
import { requireAdmin } from "@/lib/admin/session";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const session = await requireAdmin();
  const { profile } = session;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={UserRound}
        title="Profile"
        description="How you appear to the rest of the team."
      />
      <Card>
        <CardContent className="pt-6">
          <ProfileForm
            profileId={profile.id}
            email={profile.email}
            initialDisplayName={profile.display_name}
            initialAvatarUrl={profile.avatar_url}
          />
        </CardContent>
      </Card>
    </div>
  );
}
