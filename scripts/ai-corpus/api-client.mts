import type { CorpusCaseLink } from "../../lib/ai-corpus/store.js";
import type { CorpusResult } from "../../lib/ai-corpus/types.js";

export interface CorpusApiOptions {
  baseUrl: string;
  target: "staging" | "local";
  token: string;
  fetcher?: typeof fetch;
}

export class CorpusApiClient {
  private readonly endpoint: string;
  private readonly token: string;
  private readonly fetcher: typeof fetch;

  constructor(options: CorpusApiOptions) {
    const staging =
      options.target === "staging" &&
      options.baseUrl === "https://staging.quibo.co.uk";
    const local =
      options.target === "local" &&
      /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}$/.test(options.baseUrl);
    if ((!staging && !local) || options.token.length < 32)
      throw new Error("Corpus runner target or credentials are unavailable");
    this.endpoint = `${options.baseUrl}/api/internal/ai-corpus`;
    this.token = options.token;
    this.fetcher = options.fetcher ?? fetch;
  }

  private async post<T>(
    body: Record<string, unknown>,
    form?: FormData,
  ): Promise<T> {
    const requestBody = form ?? JSON.stringify(body);
    if (form) form.set("command", JSON.stringify(body));
    const response = await this.fetcher(this.endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(form ? {} : { "content-type": "application/json" }),
      },
      body: requestBody,
    });
    const payload = (await response.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!response.ok) {
      const code =
        typeof payload?.error === "string" ? payload.error : "unavailable";
      throw new Error(`Corpus API ${response.status}: ${code}`);
    }
    return payload as T;
  }

  createCase(name: string, taxYear: string) {
    return this.post<{ id: string; name: string; taxYear: string }>({
      command: "create_case",
      name,
      taxYear,
    });
  }

  upload(
    caseId: string,
    files: { file: File; documentType: "bank" | "credit_card" | "cis" }[],
  ) {
    const form = new FormData();
    for (const item of files) form.append("files", item.file);
    return this.post<{
      batches: {
        batchId: string;
        documentIds: string[];
        documents: { id: string; sha256: string }[];
      }[];
    }>(
      {
        command: "upload",
        caseId,
        documentTypes: files.map((item) => item.documentType),
      },
      form,
    );
  }

  start(caseId: string, documentIds: string[]) {
    return this.post<{ id: string }>({ command: "start", caseId, documentIds });
  }

  advance(runId: string) {
    return this.post<{ runId: string; status: string; step: unknown }>({
      command: "advance",
      runId,
    });
  }

  results<T = unknown>(runId: string) {
    return this.post<T>({ command: "results", runId });
  }

  saveReport(report: CorpusResult, fixtureVersion: string) {
    return this.post<{ id: string }>({
      command: "save_report",
      report,
      fixtureVersion,
    });
  }

  link(link: CorpusCaseLink) {
    return this.post<{ caseId: string; documentId: string | null }>({
      command: "link",
      link,
    });
  }
}
