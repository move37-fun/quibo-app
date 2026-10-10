/**
 * The shot list: the one file to edit when the app changes.
 *
 * Each shot carries its own Notion caption. Keeping the caption next to the URL that
 * produces it is what stops the two drifting: a screen that is re-framed or renamed has
 * its description changed in the same edit, rather than months later when someone notices
 * the page describes something the image no longer shows.
 */
import type { Page } from "@playwright/test";
import type { Manifest } from "./manifest.mts";

export type SessionKind = "anon" | "admin" | "customer";
export type Section = "funnel" | "journey" | "dashboard" | "admin";

export interface Shot {
  /** Also the filename stem, and the order it appears in Notion. */
  name: string;
  section: Section;
  session: SessionKind;
  url: (m: Manifest) => string;
  /** Interact before capturing: fill a field, open a panel, scroll to a region. */
  prepare?: (page: Page, m: Manifest) => Promise<void>;
  fullPage?: boolean;
  /** The Notion caption. Bold lead sentence, then what it shows and why it is that way. */
  caption: string;
}

/** Scroll an element into the middle of the viewport and let layout settle. */
async function scrollTo(page: Page, text: string): Promise<void> {
  const target = page.getByText(text, { exact: false }).first();
  await target.scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(600);
}

export const SHOTS: Shot[] = [
  {
    name: "01-funnel-landing",
    section: "funnel",
    session: "anon",
    url: () => "/",
    caption:
      "**The front door.** The landing page leads with the typical refund and a single input: what actually lands in your bank each month. No navigation, no sign-up wall, and no explanation of what the Construction Industry Scheme is before you are allowed to find out whether you are owed money.",
  },
  {
    name: "02-funnel-trade-plumber",
    section: "funnel",
    session: "anon",
    url: () => "/plumber-tax-calculator",
    caption:
      "**One page per trade.** A plumber and a roofer have different costs, different averages and, more importantly, a different self-image. Each trade gets its own page, headline and numbers, generated from one shared engine, so a plumber reads about the van, the tools and the fittings they fronted. These are also the pages that do the work in search.",
  },
  {
    name: "03-funnel-trade-electrician",
    section: "funnel",
    session: "anon",
    url: () => "/electrician-tax-calculator",
    caption:
      "**The same engine, a different trade.** Every per-trade page is generated from one content model with accountant-signed averages, so adding a trade is a data change rather than a new page to maintain. The alternative, hand-writing each one, is how marketing sites rot.",
  },
  {
    name: "10-journey-documents",
    section: "journey",
    session: "anon",
    url: (m) => `/upload/${m.token}/documents`,
    caption:
      "**The document step, with the whole journey still visible.** Four numbered steps across the top, and a plain statement of what is wanted: bank statements, plus CIS and credit card statements if there are any. The link is resumable, which is why the page says nothing is lost if you stop halfway.",
  },
  {
    name: "11-journey-coverage",
    section: "journey",
    session: "anon",
    url: (m) => `/upload/${m.token}/documents`,
    prepare: (page) => scrollTo(page, "Statement coverage"),
    caption:
      "**Coverage, month by month.** The grid shows which months of the tax year are actually covered and which are still missing, per account. A gap in the middle of a year is the single most common reason a return is wrong, so the product makes it visible rather than discovering it later.",
  },
  {
    name: "12-journey-parsed",
    section: "journey",
    session: "anon",
    url: (m) => `/upload/${m.token}/documents`,
    prepare: (page) => scrollTo(page, "Your documents"),
    fullPage: false,
    caption:
      "**Every statement, read and checked.** Each file reports what the AI found in it: the period it covers and how many payments it contains. The customer can see the machine's work per document rather than being handed one number and asked to trust it.",
  },
  {
    name: "30-admin-overview",
    section: "admin",
    session: "admin",
    url: () => "/admin",
    caption:
      "**The internal control room.** Leads over the last fortnight and their progress through the claim. With no alerting in place by deliberate choice, after an unthrottled alert once sent thousands of messages in a month, this page is how a stalled case is actually noticed.",
  },
  {
    name: "31-admin-leads",
    section: "admin",
    session: "admin",
    url: () => "/admin/leads",
    caption:
      "**Every lead and the stage it has reached.** The operational view behind the funnel: who arrived, what they have sent, and what the pipeline has done with it.",
  },
  {
    name: "32-admin-lead-detail",
    section: "admin",
    session: "admin",
    url: (m) => `/admin/leads/${m.heroLeadId}`,
    caption:
      "**One case, end to end.** Profile, documents, the answers given, and a full activity trail. The audit log underneath is not decoration: document access, messages, sign-ins and role changes are all recorded, because a product holding bank statements has to be able to say who looked at what.",
  },
];
