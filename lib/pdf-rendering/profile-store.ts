import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";
import type {
  ProfileLookup,
  RenderingBinding,
  RenderingProfileId,
} from "./profiles";
export interface RenderingProfileStore {
  lookup(
    artifactId: string,
    leadId: string,
    figureDigest: string,
  ): Promise<ProfileLookup>;
}

/** Permit schema compatibility only for this registry/RPC, never an arbitrary database error. */
export function missingRenderingSchema(
  error: { code?: string; message?: string },
  target:
    | "prepared_return_rendering_profiles"
    | "stage_prepared_return_with_profile",
): boolean {
  return (
    ["42P01", "42883", "PGRST202", "PGRST205"].includes(error.code ?? "") &&
    (error.message ?? "").includes(target)
  );
}
export class SupabaseRenderingProfileStore implements RenderingProfileStore {
  constructor(private readonly client: SupabaseClient) {}
  async lookup(
    artifactId: string,
    leadId: string,
    figureDigest: string,
  ): Promise<ProfileLookup> {
    try {
      const { data, error } = await this.client
        .from("prepared_return_rendering_profiles")
        .select("artifact_id,lead_id,figure_digest,profile_id")
        .eq("artifact_id", artifactId)
        .maybeSingle();
      if (error)
        return missingRenderingSchema(
          error,
          "prepared_return_rendering_profiles",
        )
          ? { kind: "legacy", reason: "previous_schema" }
          : { kind: "unavailable" };
      if (!data) return { kind: "legacy", reason: "absent" };
      if (
        data.lead_id !== leadId ||
        data.figure_digest !== figureDigest ||
        !["legacy-v1", "gotenberg-v1"].includes(data.profile_id)
      )
        return { kind: "unavailable" };
      return {
        kind: "bound",
        binding: {
          artifactId,
          leadId,
          figureDigest,
          profile: data.profile_id as RenderingProfileId,
        },
      };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
export class MemoryRenderingProfileStore implements RenderingProfileStore {
  private readonly bindings = new Map<string, RenderingBinding>();
  /** Staging binds once; cleanup never removes this independent recovery record. */
  record(binding: RenderingBinding): void {
    if (this.bindings.has(binding.artifactId))
      throw new Error("Immutable rendering binding");
    this.bindings.set(binding.artifactId, { ...binding });
  }
  async lookup(
    artifactId: string,
    leadId: string,
    figureDigest: string,
  ): Promise<ProfileLookup> {
    const binding = this.bindings.get(artifactId);
    if (!binding) return { kind: "legacy", reason: "absent" };
    return binding.leadId === leadId && binding.figureDigest === figureDigest
      ? { kind: "bound", binding: { ...binding } }
      : { kind: "unavailable" };
  }
}
export const memoryRenderingProfiles = new MemoryRenderingProfileStore();
let memo: RenderingProfileStore | null = null;
/** Resolve the same service-role environment as private PDF storage. */
export function getRenderingProfileStore(): RenderingProfileStore {
  if (!memo) {
    const client = getServiceSupabase();
    memo = client
      ? new SupabaseRenderingProfileStore(client)
      : memoryRenderingProfiles;
  }
  return memo;
}
/** Authorisation checks the prepared binding, without reselecting today's feature flag. */
export async function assertPreparedArtifactProfile(
  artifactId: string,
  leadId: string,
  figureDigest: string,
): Promise<boolean> {
  return (
    (await getRenderingProfileStore().lookup(artifactId, leadId, figureDigest))
      .kind !== "unavailable"
  );
}
