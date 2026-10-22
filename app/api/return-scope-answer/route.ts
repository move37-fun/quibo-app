import { NextResponse } from "next/server";
import { z } from "zod";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { RETURN_SCOPE_QUESTION_VERSIONS } from "@/config/return-scope";
import { resolveScopeAccess } from "@/lib/return-scope/access";
import { getReturnScopeStore } from "@/lib/return-scope/store";

export const dynamic = "force-dynamic";
const proof = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("token"), token: z.string().min(1).max(512) }),
  z.object({ kind: z.literal("session"), leadId: z.string().uuid() }),
  z.object({
    kind: z.literal("receipt"),
    token: z.string().regex(/^[a-f0-9]{64}$/),
  }),
]);
const requestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("read"),
    proof,
    questionVersion: z.string().min(1).max(32),
  }),
  z.object({
    action: z.literal("record"),
    proof,
    id: z.string().uuid(),
    answer: z.enum(["yes", "no"]),
    questionVersion: z.string().min(1).max(32),
  }),
]);
function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

/** One narrow post-payment evidence operation. Receipt proofs never reach general answer editing. */
export async function POST(request: Request) {
  if (!PAPER_POST_FLOW_ENABLED)
    return json({ ok: false, error: "Not found." }, 404);
  let body: z.infer<typeof requestSchema>;
  try {
    body = requestSchema.parse(await request.json());
  } catch {
    return json({ ok: false, error: "Invalid request." }, 400);
  }
  try {
    if (!RETURN_SCOPE_QUESTION_VERSIONS.has(body.questionVersion))
      return json(
        {
          ok: false,
          error:
            "This question has changed. Please refresh the page before answering.",
        },
        409,
      );
    const context = await resolveScopeAccess(body.proof);
    if (context instanceof Response) return context;
    if (!context) return json({ ok: false, error: "Not found." }, 404);
    const store = getReturnScopeStore();
    if (!store) throw new Error("Unavailable");
    if (body.action === "record") {
      const result = await store.append({
        ...context,
        id: body.id,
        answer: body.answer,
        questionVersion: body.questionVersion,
      });
      if (result.status === "conflict")
        return json(
          {
            ok: false,
            error:
              "This answer could not be verified. Please refresh the page.",
          },
          409,
        );
      if (result.status !== "saved") throw new Error("Unavailable");
    }
    // The acknowledged event might be an old retry. Always return the current head,
    // so an obsolete No cannot override a newer Yes from another browser window.
    const latest = await store.latest(context, body.questionVersion);
    if (latest === "unavailable" || (body.action === "record" && !latest))
      throw new Error("Unavailable");
    return json({
      ok: true,
      latest,
      ...(body.action === "record" ? { acknowledgedId: body.id } : {}),
    });
  } catch {
    // No credentials, answers or case identifiers enter logs.
    console.error("[return-scope] evidence operation unavailable");
    return json(
      {
        ok: false,
        error: "We couldn't save or load your answer. Please try again.",
      },
      503,
    );
  }
}
