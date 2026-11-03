import { z } from "zod";

const manifestEntry = z.object({
  id: z.uuid(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const prompt = z.object({
  id: z.uuid(),
  version: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export const bankPromptRecoveryInput = z.object({
  oldPromptId: z.uuid(),
  newPromptId: z.uuid(),
  manifest: z.array(manifestEntry).min(1).max(1000),
  reason: z.string().trim().min(10).max(1000),
});
export const bankPromptRecoveryReview = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("eligible"),
    manifest: z.array(manifestEntry).min(1),
    generation: z.number().int().nonnegative(),
    oldPrompt: prompt,
    newPrompt: prompt,
  }),
  z.object({ kind: z.literal("refused"), reason: z.string() }),
]);
export const bankPromptRecoveryResult = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("recovered"),
    generation: z.number().int().positive(),
    auditId: z.uuid(),
  }),
  z.object({ kind: z.literal("refused"), reason: z.string() }),
]);
export type BankPromptRecoveryReview = z.infer<typeof bankPromptRecoveryReview>;
export type BankPromptRecoveryInput = z.infer<typeof bankPromptRecoveryInput>;
