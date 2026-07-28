"use client";

/**
 * Global admin command palette (⌘K / Ctrl+K).
 *
 * One entry point for the whole dashboard: jump to any page, run the two account
 * actions, and search leads, contact enquiries and WhatsApp contacts at once. Before
 * this, finding a person meant knowing which of the twelve pages held them and using
 * that page's own filter box — three filters that couldn't see each other.
 *
 * Renders BOTH the top-bar trigger and the dialog, so the shell mounts one component and
 * the shortcut is discoverable without knowing it exists.
 *
 * cmdk runs with `shouldFilter={false}`: results from the server are already matched (a
 * uuid fragment scores terribly against a fuzzy matcher and would be dropped), and the
 * static entries are filtered with the tested `matchesQuery`. All filtering, one rule.
 */

import { Loader2, SearchIcon, TriangleAlert, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useAdminTheme } from "@/components/admin/AdminThemeProvider";
import { Badge } from "@/components/ui/badge";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  matchesQuery,
  PALETTE_ACTIONS,
  type PaletteActionId,
  type PaletteGroup,
  paletteDestinations,
} from "@/lib/admin/palette-items";
import type {
  ConversationHit,
  EnquiryHit,
  LeadHit,
  SearchResults,
} from "@/lib/admin/search";
import { statusStyle } from "@/lib/admin/status";

/**
 * Minimum characters before a request goes out.
 *
 * Deliberately a local copy of MIN_SEARCH_LENGTH rather than an import: that constant
 * lives in lib/admin/search-query.ts, which pulls in libphonenumber-js for E.164
 * normalisation, and importing it here would drag that whole library into the admin
 * client bundle for the sake of the number 2. The route re-validates the term with the
 * real parser, so if these two ever drift the only cost is a request that returns
 * empty — never a wrong result.
 */
const MIN_QUERY_LENGTH = 2;

/** Long enough to swallow a burst of typing, short enough to feel live. */
const DEBOUNCE_MS = 200;

const EMPTY_RESULTS: SearchResults = {
  leads: [],
  enquiries: [],
  conversations: [],
};

/** Group headings in the order they appear, after the search results. */
const DESTINATION_GROUPS: PaletteGroup[] = ["Go to", "Records", "Account"];

export function CommandPalette() {
  const router = useRouter();
  const { resolved, setTheme } = useAdminTheme();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<SearchResults>(EMPTY_RESULTS);
  const [loading, setLoading] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [isMac, setIsMac] = React.useState(false);
  const signOutRef = React.useRef<HTMLFormElement>(null);

  const destinations = React.useMemo(() => paletteDestinations(), []);
  const term = query.trim();

  // ⌘K on macOS, Ctrl+K elsewhere. Same shape as the sidebar's ⌘B handler in
  // components/ui/sidebar.tsx — no clash, and preventDefault stops Chrome from
  // hijacking Ctrl+K into the address bar.
  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((prev) => !prev);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Shortcut hint only — read after mount so SSR and the first client render agree.
  React.useEffect(() => {
    setIsMac(/mac/i.test(navigator.platform ?? ""));
  }, []);

  // Debounced search. The AbortController is what keeps a fast typist honest: without
  // it, an earlier slower response can land after a later one and show stale rows.
  React.useEffect(() => {
    if (!open || term.length < MIN_QUERY_LENGTH) {
      setResults(EMPTY_RESULTS);
      setLoading(false);
      setFailed(false);
      return;
    }
    setLoading(true);
    setFailed(false);
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/admin/search?q=${encodeURIComponent(term)}`,
          { signal: controller.signal },
        );
        if (!res.ok) throw new Error(`search failed: ${res.status}`);
        setResults((await res.json()) as SearchResults);
        setLoading(false);
      } catch {
        // An abort is the expected path on every keystroke — not a failure to report.
        if (controller.signal.aborted) return;
        setResults(EMPTY_RESULTS);
        setFailed(true);
        setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, term]);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    // Reset on close so reopening starts clean rather than on a stale result set.
    if (!next) {
      setQuery("");
      setResults(EMPTY_RESULTS);
      setFailed(false);
    }
  }

  function go(href: string) {
    handleOpenChange(false);
    router.push(href);
  }

  function runAction(id: PaletteActionId) {
    if (id === "switch-theme") {
      // Flip what's on screen now, so "system" resolves to a concrete choice.
      setTheme(resolved === "dark" ? "light" : "dark");
      handleOpenChange(false);
      return;
    }
    handleOpenChange(false);
    // Sign-out is a server POST (it clears the Supabase cookies), so submit the real
    // form rather than fetching — the redirect to /login has to be followed.
    signOutRef.current?.requestSubmit();
  }

  const searching = term.length >= MIN_QUERY_LENGTH;
  const visibleDestinations = destinations.filter((d) =>
    matchesQuery(term, [d.label, ...d.keywords]),
  );
  const visibleActions = PALETTE_ACTIONS.filter((a) =>
    matchesQuery(term, [a.label, ...a.keywords]),
  );

  return (
    <>
      {/* Hidden form so "Log out" can POST /auth/signout, same endpoint as the
          sidebar account menu. */}
      <form ref={signOutRef} action="/auth/signout" method="post" hidden />

      <button
        type="button"
        onClick={() => setOpen(true)}
        className="ml-auto flex h-8 items-center gap-2 rounded-lg border border-border bg-muted/40 px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <SearchIcon className="size-4" />
        <span className="hidden sm:inline">Search…</span>
        <kbd className="hidden rounded border border-border px-1 font-sans text-xs sm:inline">
          {isMac ? "⌘K" : "Ctrl K"}
        </kbd>
      </button>

      <CommandDialog open={open} onOpenChange={handleOpenChange}>
        <Command shouldFilter={false} loop>
          <CommandInput
            autoFocus
            value={query}
            onValueChange={setQuery}
            placeholder="Search leads, enquiries, WhatsApp — or jump to a page…"
          />
          <CommandList>
            {loading && (
              <div className="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Searching…
              </div>
            )}

            {/* Two different failures, two messages: nothing matched vs the search
                itself didn't run. Same reasoning as FileLink's split. */}
            {failed && (
              <div className="flex items-center gap-2 px-3 py-4 text-sm text-destructive">
                <TriangleAlert className="size-4" />
                Search unavailable — try again.
              </div>
            )}
            {!loading && !failed && <CommandEmpty>No results.</CommandEmpty>}

            {searching && results.leads.length > 0 && (
              <CommandGroup heading="Leads">
                {results.leads.map((lead) => (
                  <LeadRow
                    key={lead.id}
                    lead={lead}
                    onSelect={() => go(`/admin/leads/${lead.id}`)}
                  />
                ))}
              </CommandGroup>
            )}

            {searching && results.enquiries.length > 0 && (
              <CommandGroup heading="Contact enquiries">
                {results.enquiries.map((enquiry) => (
                  <EnquiryRow
                    key={enquiry.id}
                    enquiry={enquiry}
                    // No detail route for enquiries — land on the table with the
                    // filter pre-filled, which is where the row actually is.
                    onSelect={() =>
                      go(
                        `/admin/contact-enquiries?q=${encodeURIComponent(term)}`,
                      )
                    }
                  />
                ))}
              </CommandGroup>
            )}

            {searching && results.conversations.length > 0 && (
              <CommandGroup heading="WhatsApp">
                {results.conversations.map((conversation) => (
                  <ConversationRow
                    key={conversation.contact}
                    conversation={conversation}
                    onSelect={() =>
                      go(
                        `/admin/whatsapp?c=${encodeURIComponent(conversation.contact)}`,
                      )
                    }
                  />
                ))}
              </CommandGroup>
            )}

            {DESTINATION_GROUPS.map((group) => {
              const items = visibleDestinations.filter(
                (d) => d.group === group,
              );
              if (items.length === 0) return null;
              return (
                <CommandGroup key={group} heading={group}>
                  {items.map((item) => (
                    <CommandItem
                      key={item.href}
                      value={`destination:${item.href}`}
                      onSelect={() => go(item.href)}
                    >
                      <item.icon />
                      <span>{item.label}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}

            {visibleActions.length > 0 && (
              <CommandGroup heading="Actions">
                {visibleActions.map((action) => (
                  <CommandItem
                    key={action.id}
                    value={`action:${action.id}`}
                    onSelect={() => runAction(action.id)}
                  >
                    <action.icon />
                    <span>{action.label}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}

/** Secondary line under a result's title: the identifying details, joined. */
function SubLine({ parts }: { parts: (string | null | undefined)[] }) {
  const text = parts.filter(Boolean).join(" · ");
  if (!text) return null;
  return <span className="truncate text-xs text-muted-foreground">{text}</span>;
}

function LeadRow({ lead, onSelect }: { lead: LeadHit; onSelect: () => void }) {
  const status = statusStyle(lead.status);
  return (
    <CommandItem value={`lead:${lead.id}`} onSelect={onSelect}>
      <UserRound />
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{lead.name || "Unnamed lead"}</span>
        <SubLine parts={[lead.email, lead.mobile]} />
      </span>
      <Badge variant={status.variant} className="ml-auto shrink-0">
        <status.icon />
        {status.label}
      </Badge>
    </CommandItem>
  );
}

function EnquiryRow({
  enquiry,
  onSelect,
}: {
  enquiry: EnquiryHit;
  onSelect: () => void;
}) {
  return (
    <CommandItem value={`enquiry:${enquiry.id}`} onSelect={onSelect}>
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{enquiry.name || "Unnamed enquiry"}</span>
        <SubLine parts={[enquiry.email, enquiry.phone]} />
      </span>
    </CommandItem>
  );
}

function ConversationRow({
  conversation,
  onSelect,
}: {
  conversation: ConversationHit;
  onSelect: () => void;
}) {
  return (
    <CommandItem
      value={`conversation:${conversation.contact}`}
      onSelect={onSelect}
    >
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{conversation.contact}</span>
        <SubLine parts={[conversation.lastBody]} />
      </span>
      {/* The one thing no other source can tell you: this number has no lead row. */}
      {!conversation.leadId && (
        <Badge variant="outline" className="ml-auto shrink-0">
          No lead
        </Badge>
      )}
    </CommandItem>
  );
}
