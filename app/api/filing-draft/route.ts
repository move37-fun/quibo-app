/** Restore and autosave filing inputs under the same proof as the Form step. */
import { NextResponse } from "next/server";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { getFilingDraftStore } from "@/lib/filing/filing-draft-store";
import { parseFilingDraftValues } from "@/lib/filing/filing-draft-values";
import { preparedArtifactDigest } from "@/lib/filing/prepared-artifact-digest";
import { snapshotFromCaseFigure } from "@/lib/filing/snapshot-from-case-figure";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import {
  type CaseFigureSubject,
  loadCaseFigure,
} from "@/lib/recompute/load-case-figure";
import { parseCaseOwnership } from "@/lib/upload/case-ownership";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "private, no-store" };
const notFound = () =>
  NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });

export async function POST(request: Request) {
  if (!PAPER_POST_FLOW_ENABLED || !EXPENSE_TAXONOMY_SIGNED_OFF)
    return notFound();
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 16_384)
      return NextResponse.json({ error: "invalid_draft" }, { status: 400 });
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid_draft" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "invalid_draft" }, { status: 400 });
  }
  const ownership = parseCaseOwnership(body.ownership);
  if (!ownership || !["load", "save"].includes(String(body.action))) {
    return NextResponse.json({ error: "invalid_draft" }, { status: 400 });
  }

  let leadId: string;
  let subject: CaseFigureSubject;
  if (ownership.kind === "token") {
    if (!TOKEN_JOURNEY_STEPPED) return notFound();
    const resolved = await getCisDocumentStore().findLeadForUnexpiredToken(
      ownership.token,
    );
    if (!resolved) return notFound();
    leadId = resolved;
    subject = { kind: "lead", leadId };
  } else {
    if (!CUSTOMER_DASHBOARD_ENABLED) return notFound();
    const gate = await requireCustomerApiSession();
    if (gate.status === "mfa-required") return gate.response;
    const profile = gate.status === "ok" ? gate.profile : null;
    if (!profile?.email) return notFound();
    const cases = await findAdoptableCases(profile.email);
    const selected = cases.find((item) => item.leadId === ownership.leadId);
    if (!selected) return notFound();
    leadId = selected.leadId;
    subject = {
      kind: "profile",
      leadId,
      profileId: profile.id,
      taxYear: selected.taxYear,
      taxRegion: selected.taxRegion,
    };
  }

  const store = getFilingDraftStore();
  if (body.action === "save") {
    const values = parseFilingDraftValues(body.values);
    if (!values)
      return NextResponse.json({ error: "invalid_draft" }, { status: 400 });
    if (!(await store.save(leadId, values))) {
      return NextResponse.json({ error: "draft_unavailable" }, { status: 503 });
    }
    return NextResponse.json({ ok: true }, { headers: noStore });
  }

  const draft = await store.load(leadId);
  if (draft === "unavailable") {
    return NextResponse.json({ error: "draft_unavailable" }, { status: 503 });
  }
  if (!draft)
    return NextResponse.json({ ok: true, draft: null }, { headers: noStore });
  let reviewed = false;
  if (draft.reviewDigest) {
    const current = snapshotFromCaseFigure(await loadCaseFigure(subject));
    reviewed = Boolean(
      current && (await preparedArtifactDigest(current)) === draft.reviewDigest,
    );
  }
  return NextResponse.json(
    {
      ok: true,
      draft: { values: draft.values, reviewed },
    },
    { headers: noStore },
  );
}
