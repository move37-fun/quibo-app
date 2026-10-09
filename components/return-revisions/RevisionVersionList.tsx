import type { PublishedRevision } from "@/lib/return-revisions/types";
export function revisionHref(formHref: string, id: string): string {
  return `${formHref}${formHref.includes("?") ? "&" : "?"}revision=${encodeURIComponent(id)}`;
}
export function RevisionVersionList({
  formHref,
  published,
  selectedId,
}: {
  formHref: string;
  published: readonly PublishedRevision[];
  selectedId?: string;
}) {
  return (
    <nav
      aria-label="Your return versions"
      className="flex flex-wrap gap-2 text-sm"
    >
      <a
        href={formHref}
        aria-current={!selectedId ? "page" : undefined}
        className="rounded-lg border border-border px-3 py-2 aria-[current=page]:bg-primary/15"
      >
        Original
      </a>
      {published.map((revision) => (
        <a
          key={revision.id}
          href={revisionHref(formHref, revision.id)}
          aria-current={selectedId === revision.id ? "page" : undefined}
          className="rounded-lg border border-border px-3 py-2 aria-[current=page]:bg-primary/15"
        >
          Revision {revision.version}
          <span className="ml-2 text-muted-foreground">
            {new Date(revision.publishedAt).toLocaleDateString("en-GB", {
              day: "numeric",
              month: "short",
              year: "numeric",
              timeZone: "UTC",
            })}
          </span>
        </a>
      ))}
    </nav>
  );
}
