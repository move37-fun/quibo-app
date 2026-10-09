/** Private, time-limited storage for the exact return rendered before payment. */
import "server-only";
import { PDF } from "@libpdf/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PREPARED_RETURN_PDF_RETENTION_DAYS } from "@/config/retention";
import {
  type MemoryRenderingProfileStore,
  memoryRenderingProfiles,
  missingRenderingSchema,
  SupabaseRenderingProfileStore,
} from "@/lib/pdf-rendering/profile-store";
import {
  profileFromLookup,
  type RenderingProfileId,
} from "@/lib/pdf-rendering/profiles";
import { getServiceSupabase } from "@/lib/supabase/server";

const BUCKET = "prepared-returns";
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const RETENTION_MS = PREPARED_RETURN_PDF_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export interface PreparedArtifact {
  id: string;
  leadId: string;
  figureDigest: string;
  bytes: Uint8Array;
}

export interface PreparedArtifactStore {
  stage(input: {
    leadId: string;
    figureDigest: string;
    bytes: Uint8Array;
    replacesArtifactId?: string;
    renderingProfile?: RenderingProfileId;
  }): Promise<string | null>;
  markReady(id: string, leadId: string, figureDigest: string): Promise<boolean>;
  latestReady(
    leadId: string,
    figureDigest: string,
    replacesArtifactId?: string,
    expectedProfile?: RenderingProfileId,
  ): Promise<PreparedArtifact | null>;
  readyById(
    id: string,
    leadId: string,
    figureDigest: string,
    expectedProfile?: RenderingProfileId,
  ): Promise<PreparedArtifact | null>;
  cleanupExpired(): Promise<number>;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** Reject corrupt or incomplete output before it can qualify a card charge. */
export async function validPreparedPdf(bytes: Uint8Array): Promise<boolean> {
  if (bytes.length < 100 || bytes.length > MAX_PDF_BYTES) return false;
  try {
    const pdf = await PDF.load(bytes);
    return pdf.getPages().length >= 11;
  } catch {
    return false;
  }
}

type ArtifactRow = {
  id: string;
  lead_id: string;
  figure_digest: string;
  object_path: string;
  content_sha256: string;
};

export class SupabasePreparedArtifactStore implements PreparedArtifactStore {
  constructor(private readonly client: SupabaseClient) {}

  async stage(input: {
    leadId: string;
    figureDigest: string;
    bytes: Uint8Array;
    replacesArtifactId?: string;
    renderingProfile?: RenderingProfileId;
  }): Promise<string | null> {
    if (!(await validPreparedPdf(input.bytes))) return null;
    const id = crypto.randomUUID();
    const path = `${input.leadId}/${id}.pdf`;
    const contentSha256 = await sha256(input.bytes);
    try {
      const { error: uploadError } = await this.client.storage
        .from(BUCKET)
        .upload(path, input.bytes, {
          contentType: "application/pdf",
          upsert: false,
        });
      if (uploadError) {
        console.error("[filing] prepared PDF upload failed");
        return null;
      }
      const row = {
        id,
        lead_id: input.leadId,
        figure_digest: input.figureDigest,
        replaces_artifact_id: input.replacesArtifactId ?? null,
        object_path: path,
        content_sha256: contentSha256,
        expires_at: new Date(Date.now() + RETENTION_MS).toISOString(),
      };
      let { error } = await this.client.rpc(
        "stage_prepared_return_with_profile",
        {
          p_id: id,
          p_lead_id: input.leadId,
          p_figure_digest: input.figureDigest,
          p_replaces_artifact_id: input.replacesArtifactId ?? null,
          p_object_path: path,
          p_content_sha256: contentSha256,
          p_expires_at: row.expires_at,
          p_profile_id: input.renderingProfile ?? "legacy-v1",
        },
      );
      if (
        error &&
        missingRenderingSchema(error, "stage_prepared_return_with_profile") &&
        (input.renderingProfile ?? "legacy-v1") === "legacy-v1"
      ) {
        ({ error } = await this.client
          .from("prepared_return_artifacts")
          .insert(row));
      }
      if (error) {
        console.error("[filing] prepared PDF record failed");
        await this.client.storage.from(BUCKET).remove([path]);
        return null;
      }
      return id;
    } catch {
      // A transport failure can arrive after the upload/RPC committed. Refuse
      // the preparation and remove its private bytes rather than orphan them.
      console.error("[filing] prepared PDF staging failed");
      try {
        await this.client.storage.from(BUCKET).remove([path]);
      } catch {
        /* Cleanup failed; never make this preparation usable. */
      }
      return null;
    }
  }

  async markReady(
    id: string,
    leadId: string,
    figureDigest: string,
  ): Promise<boolean> {
    const { data, error } = await this.client
      .from("prepared_return_artifacts")
      .update({ status: "ready" })
      .eq("id", id)
      .eq("lead_id", leadId)
      .eq("figure_digest", figureDigest)
      .gt("expires_at", new Date().toISOString())
      .select("id")
      .maybeSingle();
    if (error) console.error("[filing] prepared PDF readiness failed");
    return !error && data?.id === id;
  }

  async latestReady(
    leadId: string,
    figureDigest: string,
    replacesArtifactId?: string,
    expectedProfile?: RenderingProfileId,
  ): Promise<PreparedArtifact | null> {
    let query = this.client
      .from("prepared_return_artifacts")
      .select("id, lead_id, figure_digest, object_path, content_sha256")
      .eq("lead_id", leadId)
      .eq("figure_digest", figureDigest)
      .eq("status", "ready")
      .gt("expires_at", new Date().toISOString());
    if (replacesArtifactId) {
      query = query.eq("replaces_artifact_id", replacesArtifactId);
    }
    const { data, error } = await query.order("created_at", {
      ascending: false,
    });
    if (error) {
      console.error("[filing] prepared PDF lookup failed");
      return null;
    }
    for (const row of (data ?? []) as ArtifactRow[]) {
      if (expectedProfile && !(await this.matchesProfile(row, expectedProfile)))
        continue;
      const artifact = await this.download(row);
      if (artifact) return artifact;
    }
    return null;
  }

  private async matchesProfile(row: ArtifactRow, profile: RenderingProfileId) {
    const lookup = await new SupabaseRenderingProfileStore(this.client).lookup(
      row.id,
      row.lead_id,
      row.figure_digest,
    );
    return (
      lookup.kind !== "unavailable" && profileFromLookup(lookup) === profile
    );
  }

  async readyById(
    id: string,
    leadId: string,
    figureDigest: string,
    expectedProfile?: RenderingProfileId,
  ) {
    const { data, error } = await this.client
      .from("prepared_return_artifacts")
      .select("id, lead_id, figure_digest, object_path, content_sha256")
      .eq("id", id)
      .eq("lead_id", leadId)
      .eq("figure_digest", figureDigest)
      .eq("status", "ready")
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (error || !data) return null;
    if (
      expectedProfile &&
      !(await this.matchesProfile(data as ArtifactRow, expectedProfile))
    )
      return null;
    return this.download(data as ArtifactRow);
  }

  private async download(row: ArtifactRow): Promise<PreparedArtifact | null> {
    const { data: blob, error: downloadError } = await this.client.storage
      .from(BUCKET)
      .download(row.object_path);
    if (downloadError || !blob) {
      console.error("[filing] prepared PDF download failed");
      return null;
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (
      (await sha256(bytes)) !== row.content_sha256 ||
      !(await validPreparedPdf(bytes))
    ) {
      console.error("[filing] prepared PDF integrity check failed");
      return null;
    }
    return {
      id: row.id,
      leadId: row.lead_id,
      figureDigest: row.figure_digest,
      bytes,
    };
  }

  async cleanupExpired(): Promise<number> {
    const { data, error } = await this.client
      .from("prepared_return_artifacts")
      .select("id, object_path")
      .lt("expires_at", new Date().toISOString())
      .order("expires_at", { ascending: true })
      .limit(50);
    if (error) {
      console.error("[filing] prepared PDF cleanup lookup failed");
      return 0;
    }
    let removed = 0;
    for (const row of data ?? []) {
      const { error: storageError } = await this.client.storage
        .from(BUCKET)
        .remove([row.object_path]);
      if (storageError) continue;
      const { error: deleteError } = await this.client
        .from("prepared_return_artifacts")
        .delete()
        .eq("id", row.id);
      if (!deleteError) removed++;
    }
    return removed;
  }
}

export class MemoryPreparedArtifactStore implements PreparedArtifactStore {
  constructor(
    private readonly profiles: MemoryRenderingProfileStore = memoryRenderingProfiles,
  ) {}
  private rows: Array<
    PreparedArtifact & {
      ready: boolean;
      expiresAt: number;
      replacesArtifactId?: string;
      renderingProfile?: RenderingProfileId;
    }
  > = [];

  async stage(input: {
    leadId: string;
    figureDigest: string;
    bytes: Uint8Array;
    replacesArtifactId?: string;
    renderingProfile?: RenderingProfileId;
  }): Promise<string | null> {
    if (!(await validPreparedPdf(input.bytes))) return null;
    const id = crypto.randomUUID();
    const profile = input.renderingProfile ?? "legacy-v1";
    if (input.replacesArtifactId) {
      const original = await this.profiles.lookup(
        input.replacesArtifactId,
        input.leadId,
        input.figureDigest,
      );
      if (
        original.kind === "unavailable" ||
        profileFromLookup(original) !== profile
      )
        return null;
    }
    this.profiles.record({
      artifactId: id,
      leadId: input.leadId,
      figureDigest: input.figureDigest,
      profile,
    });
    this.rows.push({
      id,
      leadId: input.leadId,
      figureDigest: input.figureDigest,
      bytes: input.bytes,
      replacesArtifactId: input.replacesArtifactId,
      renderingProfile: profile,
      ready: false,
      expiresAt: Date.now() + RETENTION_MS,
    });
    return id;
  }

  async markReady(id: string, leadId: string, figureDigest: string) {
    const row = this.rows.find(
      (item) =>
        item.id === id &&
        item.leadId === leadId &&
        item.figureDigest === figureDigest &&
        item.expiresAt > Date.now(),
    );
    if (!row) return false;
    row.ready = true;
    return true;
  }

  async latestReady(
    leadId: string,
    figureDigest: string,
    replacesArtifactId?: string,
    expectedProfile?: RenderingProfileId,
  ) {
    return (
      this.rows
        .filter(
          (item) =>
            item.ready &&
            item.leadId === leadId &&
            item.figureDigest === figureDigest &&
            (!replacesArtifactId ||
              item.replacesArtifactId === replacesArtifactId) &&
            (!expectedProfile || item.renderingProfile === expectedProfile) &&
            item.expiresAt > Date.now(),
        )
        .at(-1) ?? null
    );
  }

  async readyById(
    id: string,
    leadId: string,
    figureDigest: string,
    expectedProfile?: RenderingProfileId,
  ) {
    return (
      this.rows.find(
        (item) =>
          item.id === id &&
          item.ready &&
          item.leadId === leadId &&
          item.figureDigest === figureDigest &&
          (!expectedProfile || item.renderingProfile === expectedProfile) &&
          item.expiresAt > Date.now(),
      ) ?? null
    );
  }

  async cleanupExpired() {
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => row.expiresAt > Date.now());
    return before - this.rows.length;
  }
}

let memo: PreparedArtifactStore | null = null;

export function getPreparedArtifactStore(): PreparedArtifactStore {
  if (memo) return memo;
  const client = getServiceSupabase();
  memo = client
    ? new SupabasePreparedArtifactStore(client)
    : new MemoryPreparedArtifactStore();
  return memo;
}
