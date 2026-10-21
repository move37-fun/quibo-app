"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { RevisionForm } from "@/components/return-revisions/RevisionForm";
import { RevisionVersionList } from "@/components/return-revisions/RevisionVersionList";
import { Button } from "@/components/ui/button";
import { ReturnCloseBody } from "@/components/upload/ReturnCloseBody";
import { formCalculationExplanation } from "@/lib/filing/form-calculation-explanation";
import { onlineHandoverFrom } from "@/lib/filing/online-handover";
import {
  authorizedCalculationRows,
  authorizedRefundPence,
  preparePaidReturn,
} from "@/lib/filing/paid-return";
import { AMENDMENT_GUIDANCE } from "@/lib/return-revisions/filing-guidance";
import {
  demoAnswers,
  demoApplied,
  demoResult,
  demoRevisedSnapshot,
  demoRevisionDigest,
  demoSnapshot,
} from "./fixture";

/** Exercise the production close with a local transport, without Stripe or case data. */
export function ReturnPreviewFixture({
  revisionMode: initialRevisionMode,
  lostResponse = false,
  profile: initialProfile = "legacy-v1",
}: {
  revisionMode?: "original" | "draft" | "filed" | "published";
  lostResponse?: boolean;
  profile?: "legacy-v1" | "gotenberg-v1";
}) {
  const [profile, setProfile] = useState(initialProfile);
  const profileQuery =
    profile === "gotenberg-v1" ? "?profile=gotenberg-v1" : "";
  const [revisionMode, setRevisionMode] = useState(initialRevisionMode);
  useEffect(() => {
    if (
      initialRevisionMode === "draft" &&
      localStorage.getItem("demo-revision-published") === "true"
    )
      setRevisionMode("published");
  }, [initialRevisionMode]);
  const [mode, setMode] = useState<"ready" | "pending" | "paid" | "declined">(
    "ready",
  );
  // Install the local transport before a paid child starts its read-only effect.
  useLayoutEffect(() => {
    const original = window.fetch;
    let scopeAnswer: {
      id: string;
      seq: number;
      answer: "yes" | "no";
      submittedAt: string;
    } | null = null;
    let scopeSequence = 0;
    window.fetch = async (input, init) => {
      if (String(input) === "/api/contact/details") {
        return Response.json({
          ok: true,
          details: {
            name: "Synthetic Customer",
            email: "synthetic@example.com",
            phone: null,
            trade: null,
          },
        });
      }
      if (String(input) === "/api/return-scope-answer") {
        const body = JSON.parse(String(init?.body));
        if (body.action === "record")
          scopeAnswer = {
            id: body.id,
            seq: ++scopeSequence,
            answer: body.answer,
            submittedAt: new Date().toISOString(),
          };
        return Response.json({
          ok: true,
          latest: scopeAnswer,
          acknowledgedId: body.id,
        });
      }
      if (String(input) === "/api/prepared-return?format=boxes") {
        const body = JSON.parse(String(init?.body));
        return Response.json({
          ok: true,
          handover: onlineHandoverFrom(
            preparePaidReturn(
              body.revisionId ? demoRevisedSnapshot : demoSnapshot,
            ),
          ),
        });
      }
      if (revisionMode) {
        const path = String(input);
        if (
          path.startsWith("/api/billing/") ||
          path === "/api/dashboard/authorize"
        )
          return new Response(
            JSON.stringify({ error: "fixture_billing_denied" }),
            { status: 403 },
          );
        if (path === "/api/return-declaration")
          return Response.json(
            {
              ok: true,
              id: "demo-declaration",
              figureDigest: demoRevisionDigest,
            },
            { status: 201 },
          );
        if (path === "/api/return-revisions/publish") {
          localStorage.setItem("demo-revision-published", "true");
          localStorage.setItem(
            "demo-publication-requests",
            String(
              Number(localStorage.getItem("demo-publication-requests") ?? 0) +
                1,
            ),
          );
          if (lostResponse)
            throw new TypeError("Simulated lost publication response");
          return Response.json({ revisionId: "demo-revision", version: 1 });
        }
        if (path === "/api/prepared-return?format=pdf") {
          const body = JSON.parse(String(init?.body));
          return original(
            body.revisionId
              ? `/dev/return-preview/pdf?revision=${revisionMode === "filed" ? "filed" : "not_filed"}&profile=${profile}`
              : `/dev/return-preview/pdf${profileQuery}`,
          );
        }
      }
      // The fixture never writes a declaration against a real case.
      if (input === "/api/return-declaration")
        return new Response(
          JSON.stringify({ ok: true, id: "development-declaration" }),
          { status: 201 },
        );
      if (input === "/api/dashboard/authorize")
        return new Response(
          JSON.stringify({
            ok: true,
            charge: mode === "declined" ? "failed" : "succeeded",
            feePence: 9900,
          }),
          { status: 201 },
        );
      if (input === "/api/prepared-return?format=pdf")
        return original(`/dev/return-preview/pdf${profileQuery}`);
      // Block all real billing requests, including replacement-card setup.
      if (String(input).startsWith("/api/billing/"))
        return new Response(
          JSON.stringify({
            error: "No real payment is available in this fixture.",
          }),
          { status: 403 },
        );
      return original(input, init);
    };
    return () => {
      window.fetch = original;
    };
  }, [mode, revisionMode, lostResponse, profile, profileQuery]);
  return (
    <div className="space-y-6">
      <div className="space-y-3 rounded-xl border border-border bg-muted p-4">
        <p className="text-sm font-medium">
          Development fixture: fabricated figures, no real payment.
        </p>
        <label className="flex items-center gap-3">
          PDF renderer
          <select
            aria-label="PDF renderer"
            className="rounded border border-border bg-background p-2"
            value={profile}
            onChange={(event) =>
              setProfile(
                event.target.value === "gotenberg-v1"
                  ? "gotenberg-v1"
                  : "legacy-v1",
              )
            }
          >
            <option value="legacy-v1">Legacy</option>
            <option value="gotenberg-v1">Gotenberg</option>
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          {(["ready", "pending", "paid", "declined"] as const).map((value) => (
            <Button
              key={value}
              variant="outline"
              onClick={() => setMode(value)}
            >
              {value}
            </Button>
          ))}
        </div>
      </div>
      {revisionMode ? (
        <>
          <RevisionVersionList
            formHref="/dev/return-preview?revisionMode=original"
            published={
              revisionMode === "published"
                ? [
                    {
                      id: "demo-revision",
                      version: 1,
                      publishedAt: "2026-10-09T10:00:00Z",
                      status: "published",
                      purchaseId: "demo-purchase",
                      leadId: "demo-lead",
                      predecessorId: null,
                      filingStatus: "not_filed",
                      guidanceAcknowledged: false,
                      profileId: null,
                      createdAt: "2026-10-09T10:00:00Z",
                      snapshot: demoRevisedSnapshot,
                      digest: demoRevisionDigest,
                      sourceVersion: 1,
                      declarationId: "demo-declaration",
                      artifactId: "demo-artifact",
                      acknowledgedFlagCodes: [],
                    },
                  ]
                : []
            }
            selectedId={
              revisionMode === "published" ? "demo-revision" : undefined
            }
          />
          {revisionMode === "filed" && <p>{AMENDMENT_GUIDANCE}</p>}
          {revisionMode === "draft" || revisionMode === "filed" ? (
            <RevisionForm
              ownership={{ kind: "token", token: "development-fixture" }}
              draft={{
                id: "demo-revision",
                purchaseId: "demo-purchase",
                leadId: "demo-lead",
                predecessorId: null,
                status: "draft",
                filingStatus: revisionMode === "filed" ? "filed" : "not_filed",
                guidanceAcknowledged: revisionMode === "filed",
                profileId: null,
                createdAt: "2026-10-09T10:00:00Z",
              }}
              candidate={{
                snapshot: demoRevisedSnapshot,
                digest: demoRevisionDigest,
                sourceVersion: 1,
                flags: [],
              }}
              previousRefundPence={authorizedRefundPence(demoSnapshot)}
              questionsHref="/dev/questions-preview"
              formHref="/dev/return-preview?revisionMode=original"
            />
          ) : (
            <ReturnCloseBody
              refundPence={authorizedRefundPence(
                revisionMode === "published"
                  ? demoRevisedSnapshot
                  : demoSnapshot,
              )}
              calculationRows={authorizedCalculationRows(
                revisionMode === "published"
                  ? demoRevisedSnapshot
                  : demoSnapshot,
              )}
              ownership={{ kind: "token", token: "development-fixture" }}
              needsCard={false}
              feePence={null}
              billingAvailable={false}
              alreadyAuthorized
              initialPaymentState="ready"
              reviewHref="/dev/questions-preview"
              revisionId={
                revisionMode === "published" ? "demo-revision" : undefined
              }
            />
          )}
        </>
      ) : (
        <ReturnCloseBody
          key={mode}
          ownership={{ kind: "token", token: "development-fixture" }}
          result={demoResult}
          applied={demoApplied}
          flags={[]}
          needsCard={false}
          feePence={9900}
          alreadyAuthorized={mode === "paid" || mode === "pending"}
          initialPaymentState={
            mode === "paid"
              ? "ready"
              : mode === "pending"
                ? "payment_pending"
                : "card_required"
          }
          reviewHref="/dev/questions-preview"
          calculationRows={formCalculationExplanation(
            demoResult,
            "rest_of_uk",
            "2025/26",
            demoAnswers,
            demoApplied,
          )}
        />
      )}
    </div>
  );
}
