/**
 * Admin-only: mint a short-lived signed URL for a private-bucket object.
 *
 * Gated by the admin role (service-role read of profiles via getCurrentProfile).
 * The bucket must be on the hard allowlist (isAdminBucket) so this can't be
 * pointed at an arbitrary bucket. The URL expires in 60s — enough to open once.
 */

import { type NextRequest, NextResponse } from "next/server";
import { ADMIN_DASHBOARD_ENABLED, ADMIN_ROLE } from "@/config/admin";
import { createSignedUrl, isAdminBucket } from "@/lib/admin/files";
import { getCurrentProfile } from "@/lib/admin/session";

export async function POST(request: NextRequest) {
  if (!ADMIN_DASHBOARD_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }

  const profile = await getCurrentProfile();
  if (!profile || profile.role !== ADMIN_ROLE) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as {
    bucket?: unknown;
    path?: unknown;
  } | null;
  const bucket = body?.bucket;
  const path = body?.path;
  if (
    typeof bucket !== "string" ||
    typeof path !== "string" ||
    !isAdminBucket(bucket)
  ) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const url = await createSignedUrl(bucket, path, 60);
  if (!url) {
    return NextResponse.json({ error: "not_available" }, { status: 404 });
  }
  return NextResponse.json({ url });
}
