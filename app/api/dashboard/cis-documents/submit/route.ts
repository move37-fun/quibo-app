import { NextResponse } from "next/server";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { MAX_STATEMENT_FILES } from "@/config/uploads";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { type UploadFile, validateStatementFiles } from "@/lib/uploads/files";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!CUSTOMER_DASHBOARD_ENABLED) {
    return NextResponse.json(
      { ok: false, error: "Not found." },
      { status: 404 },
    );
  }
  const gate = await requireCustomerApiSession();
  if (gate.status === "mfa-required") return gate.response;
  const profile = gate.status === "ok" ? gate.profile : null;
  if (!profile?.email) {
    return NextResponse.json(
      { ok: false, error: "Please sign in and try again." },
      { status: 401 },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid request." },
      { status: 400 },
    );
  }
  const leadId =
    typeof form.get("leadId") === "string"
      ? String(form.get("leadId")).trim()
      : "";
  if (!leadId) {
    return NextResponse.json(
      { ok: false, error: "We couldn't match this upload to your case." },
      { status: 400 },
    );
  }
  const cases = await findAdoptableCases(profile.email);
  if (!cases.some((entry) => entry.leadId === leadId)) {
    return NextResponse.json(
      { ok: false, error: "Not found." },
      { status: 404 },
    );
  }
  if (await getAuthorizationStore().latestForLead(leadId)) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Your return has already been authorised, so its documents cannot be changed.",
      },
      { status: 409 },
    );
  }
  if (form.get("consent") !== "true") {
    return NextResponse.json(
      {
        ok: false,
        error: "Please tick the box so we can store and check your statements.",
      },
      { status: 400 },
    );
  }
  const entries = form
    .getAll("files")
    .filter((entry): entry is File => entry instanceof File);
  const fileError = validateStatementFiles(
    entries.map((file) => ({
      name: file.name,
      size: file.size,
      type: file.type,
    })),
    MAX_STATEMENT_FILES,
  );
  if (fileError)
    return NextResponse.json({ ok: false, error: fileError }, { status: 400 });
  const files: UploadFile[] = [];
  for (const file of entries) {
    files.push({
      name: file.name,
      type: file.type,
      size: file.size,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
  }
  const result = await getCisDocumentStore().recordStatementsForVerifiedCase({
    leadId,
    consent: true,
    consentAt: new Date().toISOString(),
    files,
  });
  return NextResponse.json(result, { status: result.ok ? 201 : 400 });
}
