import Link from "next/link";
import { AdminTablePage } from "@/components/admin/AdminTablePage";
import { getAdminSupabase } from "@/lib/admin/data";
import { AD_OFFER } from "@/lib/marketing/ad-offer";

export const dynamic = "force-dynamic";

export default async function Page() {
  const db = getAdminSupabase();
  const { data: payments, error } = await db
    .from("payments")
    .select("lead_id, created_at")
    .eq("cohort", AD_OFFER.guided_149.cohort)
    .eq("status", "succeeded")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error("Guided follow-up queue unavailable");
  const leadIds = [
    ...new Set((payments ?? []).map((row) => row.lead_id).filter(Boolean)),
  ];
  const { data: leads, error: leadsError } = leadIds.length
    ? await db.from("leads").select("id, name, mobile, email").in("id", leadIds)
    : { data: [], error: null };
  if (leadsError) throw new Error("Guided contact details unavailable");
  const byId = new Map((leads ?? []).map((lead) => [lead.id, lead]));
  return (
    <div className="space-y-8">
      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="text-xl font-semibold">Guided payment follow-up</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          A £149 payment promises a call and messages. Review these paid cases
          daily and record contact in the lead notes.
        </p>
        {payments?.length ? (
          <ul className="mt-4 divide-y divide-border">
            {payments.map((payment) => {
              const lead = byId.get(payment.lead_id);
              if (!lead) return null;
              return (
                <li
                  key={`${payment.lead_id}-${payment.created_at}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                >
                  <div>
                    <Link
                      className="font-medium underline"
                      href={`/admin/leads/${lead.id}`}
                    >
                      {lead.name}
                    </Link>
                    <p className="text-muted-foreground">
                      {lead.mobile} · {lead.email}
                    </p>
                  </div>
                  <time
                    className="text-muted-foreground"
                    dateTime={payment.created_at}
                  >
                    {new Date(payment.created_at).toLocaleDateString("en-GB")}
                  </time>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">
            No guided payments yet.
          </p>
        )}
      </section>
      <AdminTablePage viewKey="payments" />
    </div>
  );
}
