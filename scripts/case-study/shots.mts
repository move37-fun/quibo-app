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
  /** Interact before capturing: fill a field, open a panel, expand a section. */
  prepare?: (page: Page, m: Manifest) => Promise<void>;
  fullPage?: boolean;
  /**
   * Capture only the card containing this text, instead of the viewport.
   *
   * Several of the most interesting regions sit above the fold on long pages, so scrolling
   * to them produces an image identical to the one above it. Clipping to the card is both
   * correct and better framed: the screenshot shows the thing the caption talks about and
   * nothing else.
   */
  clipTo?: string;
  /** The Notion caption. Bold lead sentence, then what it shows and why it is that way. */
  caption: string;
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
    clipTo: "Statement coverage",
    caption:
      "**Coverage, month by month.** The grid shows which months of the tax year are actually covered and which are still missing, per account. A gap in the middle of a year is the single most common reason a return is wrong, so the product makes it visible rather than discovering it later.",
  },
  {
    name: "12-journey-parsed",
    section: "journey",
    session: "anon",
    url: (m) => `/upload/${m.token}/documents`,
    clipTo: "Your documents",
    caption:
      "**Every statement, read and checked.** Each file reports what the AI found in it: the period it covers and how many payments it contains. The customer can see the machine's work per document rather than being handed one number and asked to trust it.",
  },
  {
    name: "13-journey-ai-review",
    section: "journey",
    session: "anon",
    url: (m) => `/upload/${m.token}/documents`,
    clipTo: "Document reading complete",
    caption:
      "**The AI proposes, and says how much it is unsure about.** Once every statement is read, the spending is sorted into categories and the product states plainly what it could not decide: 125 payments read, and a specific number of them still needing a human decision. The categorization is a proposal, never a claim on the return.",
  },
  {
    name: "14-journey-questions",
    section: "journey",
    session: "anon",
    url: (m) => `/upload/${m.token}/questions`,
    caption:
      "**One question per merchant, in plain language.** Rather than asking someone to classify transactions, the product asks whether the payments to a named merchant were for work, for some work, or personal. The running total on the right updates as each is answered, so the effect of every answer on the refund is visible while it is being given.",
  },
  {
    name: "15-journey-cis-figures",
    section: "journey",
    session: "anon",
    url: (m) => `/upload/${m.token}/questions`,
    clipTo: "Income on CIS statements",
    caption:
      "**Income read from the CIS statements, shown for confirmation.** Gross pay, tax deducted and net received, taken from twelve checked statements. Materials are called out separately and explicitly do not reach the return unless the customer confirms they personally paid for them, which is the proposal-versus-claim boundary made concrete in the interface.",
  },
  {
    name: "40-dashboard-claim",
    section: "dashboard",
    session: "customer",
    url: () => "/dashboard",
    caption:
      "**Claiming a case that was started without an account.** The tokenised journey is deliberately sign-in free, so a case belongs to an email address before it belongs to a login. When someone does sign in, the product asks them to confirm the case is theirs, and masks the name while asking, because the question is being put to someone whose identity is not yet established.",
  },
  {
    name: "41-dashboard-overview",
    section: "dashboard",
    session: "customer",
    url: (m) => `/dashboard?case=${m.heroLeadId}`,
    caption:
      "**The signed-in customer's view of their own case.** The same case as the tokenised link, reached a different way. The dashboard is a parallel door rather than a replacement, so a customer who loses the message still has a route back to their documents and figures.",
  },
  {
    name: "42-dashboard-documents",
    section: "dashboard",
    session: "customer",
    url: (m) => `/dashboard/documents?case=${m.heroLeadId}`,
    caption:
      "**Everything the customer has sent, and what became of it.** Documents stay retrievable after the return is prepared, because the person who has to sign the return is the one who needs to be able to check the evidence behind it.",
  },
  {
    name: "43-dashboard-return",
    section: "dashboard",
    session: "customer",
    url: (m) => `/dashboard/return?case=${m.heroLeadId}`,
    caption:
      "**The prepared return, from the customer's side.** The figures, the fee and the same declaration gate, reachable from an account rather than a link. Both doors converge on one case and one set of numbers.",
  },
  {
    name: "33-admin-documents",
    section: "admin",
    session: "admin",
    url: () => "/admin/documents",
    caption:
      "**Document batches across every case.** The internal view of intake: what arrived, which family it belongs to, and whether the pipeline finished with it. This is where a stalled parse gets spotted.",
  },
  {
    name: "34-admin-audit",
    section: "admin",
    session: "admin",
    url: () => "/admin/audit",
    caption:
      "**The audit log.** Document access, messages, sign-ins and role changes, recorded as they happen. Writing this early was a deliberate cost: a product handling bank data has to be able to answer who saw what, and that question is unanswerable retrospectively if nothing was recording.",
  },
  {
    name: "16-journey-return",
    section: "journey",
    session: "anon",
    url: (m) => `/upload/${m.token}/return`,
    caption:
      "**The finished return, and the price next to it.** A calculated refund on the left, a fixed ninety-nine pound download fee on the right, stated as one-time with no subscription and no percentage of the refund. The industry norm is a cut of the refund, which quietly rewards the preparer for a bigger number; a fixed fee removes that incentive and is put on the page rather than buried.",
  },
  {
    name: "17-journey-declaration",
    section: "journey",
    session: "anon",
    url: (m) => `/upload/${m.token}/return`,
    clipTo: "Confirm your declaration",
    caption:
      "**The boundary, written into the interface.** Four statements have to be confirmed before payment, including that the customer is personally responsible for the figures, not Quibo. The product prepares the return; the customer signs and files it. That single decision kept the company out of regulated agent territory, and this screen is where it stops being a policy and becomes something a user actually does.",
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
