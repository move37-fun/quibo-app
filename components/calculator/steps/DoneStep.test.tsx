// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DoneStep, type SignInLinkState } from "./DoneStep";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers — without this the previous render leaks into `screen`.
afterEach(cleanup);

/**
 * The hand-off from an anonymous estimate to an account.
 *
 * Nothing on this screen used to mention an account, so the journey simply
 * stopped after the estimate. Web capture now creates the account and mints
 * the 90-day upload token (Task 2, lib/leads/provision.ts) — the tests below
 * exercise that path; the "DoneStep — the account now exists" block below
 * covers what the screen may and may not say about it.
 */
describe("DoneStep", () => {
  it("offers NO sign-in prompt by default", () => {
    // Defaulting to false matters: the dashboard behind the sign-in link is
    // dark while CUSTOMER_DASHBOARD_ENABLED is unset, so offering it here
    // would be a dead end.
    render(<DoneStep onFileHelp={vi.fn()} />);
    expect(
      screen.queryByRole("link", { name: /create an account/i }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /sign-in link/i })).toBeNull();
  });

  // Campaign-3 decision 4: Rich's abandonment worry ("if I come back will this still
  // be there?"). The answer has to appear on screen, but this surface can promise less
  // than the WhatsApp ones — see the component's own comment.
  it("reassures the subbie their details are kept, in both states", () => {
    for (const accountsEnabled of [true, false]) {
      render(
        <DoneStep onFileHelp={vi.fn()} accountsEnabled={accountsEnabled} />,
      );
      expect(
        screen.getByText(/won.t need to fill any of that in again/i),
      ).toBeTruthy();
      cleanup();
    }
  });

  it("keeps the file-help action in both states", () => {
    // The account link is an addition, not a replacement — the paper-post route
    // is live in production and must not lose its entry point.
    for (const accountsEnabled of [true, false]) {
      render(
        <DoneStep onFileHelp={vi.fn()} accountsEnabled={accountsEnabled} />,
      );
      expect(screen.getByText(/help me file my return/i)).toBeTruthy();
      cleanup();
    }
  });
});

describe("DoneStep — the account now exists", () => {
  it("says the account is ready without claiming a session", () => {
    // Capture creates the account (Rich, 4 Sep 2026), but no session is minted:
    // every sign-in still costs a click in the inbox, so this screen must not
    // imply the subbie is already logged in.
    //
    // `accountReady` is passed explicitly because provisioning is best-effort and
    // the claim is now conditional on it — see "the account might NOT exist" below.
    render(
      <DoneStep
        onFileHelp={() => {}}
        accountsEnabled={true}
        accountReady={true}
      />,
    );

    expect(screen.getByText(/your account is ready/i)).toBeTruthy();
    // The brief's original absence check here used a numeric HTML entity for an
    // apostrophe inside a JS regex, which matches those literal escape characters
    // rather than an apostrophe — as an absence assertion it could never fail.
    // These two catch every phrasing of the forbidden claim instead, and neither
    // collides with this screen's "Email me a sign-in link" label (hyphenated
    // "sign-in" is not "signed in").
    expect(screen.queryByText(/signed in/i)).toBeNull();
    expect(screen.queryByText(/logged in/i)).toBeNull();
  });

  it("offers the sign-in link rather than sending them to sign up", () => {
    // /signup would ask them to retype the address we just stored, and would read
    // as creating an account they already have.
    //
    // The handler is passed because the button now needs something to send against:
    // the sign-in-link route is authenticated by the upload token alone, so a screen
    // with no token renders no button (see "sending the sign-in link" below).
    render(
      <DoneStep
        onFileHelp={() => {}}
        accountsEnabled={true}
        accountReady={true}
        onSendSignInLink={() => {}}
      />,
    );

    expect(
      screen.queryByRole("link", { name: /create an account/i }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: /sign-in link/i })).toBeTruthy();
  });

  it("still does not claim the calculator progress is saved", () => {
    // resume.ts keeps step/figure state in sessionStorage — "gone when the tab
    // closes" — so this remains false about the thing this screen ends.
    render(
      <DoneStep
        onFileHelp={() => {}}
        accountsEnabled={true}
        accountReady={true}
      />,
    );

    expect(screen.queryByText(/progress is saved/i)).toBeNull();
  });
});

/**
 * The screen must not promise an account that does not exist.
 *
 * Provisioning is best-effort by design — `provisionCapturedLead` never throws and
 * reports failure in its result — so a GoTrue outage or rate-limit saves the lead,
 * creates no `auth.users` row, and still returns 201. Claiming "your account is
 * ready" there is exactly the prohibition the retired "THIS PATH HAS NO ACCOUNT
 * YET" comment carried, only pointing the other way.
 */
describe("DoneStep — the account might NOT exist", () => {
  it("makes no account claim when provisioning did not report one", () => {
    render(<DoneStep onFileHelp={() => {}} accountsEnabled={true} />);

    expect(screen.queryByText(/your account is ready/i)).toBeNull();
    // The reassurance itself survives — it was true before accounts existed and
    // is still true: the details are stored either way.
    expect(
      screen.getByText(/won.t need to fill any of that in again/i),
    ).toBeTruthy();
  });

  it("offers no sign-in link when there is no account to sign in to", () => {
    // A magic link for a missing account sends nothing (shouldCreateUser: false)
    // while the route still answers `ok: true`, so the screen would report "sent"
    // for mail that was never sent.
    render(
      <DoneStep
        onFileHelp={() => {}}
        accountsEnabled={true}
        onSendSignInLink={() => {}}
      />,
    );

    expect(screen.queryByRole("button", { name: /sign-in link/i })).toBeNull();
  });
});

describe("DoneStep — sending the sign-in link", () => {
  /** The one shape that renders the button: accounts lit, account made, token held. */
  function renderWithLink(
    over: {
      onSendSignInLink?: () => void;
      onAccountPrompt?: () => void;
      signInLinkState?: SignInLinkState;
    } = {},
  ) {
    return render(
      <DoneStep
        onFileHelp={() => {}}
        accountsEnabled={true}
        accountReady={true}
        onSendSignInLink={() => {}}
        {...over}
      />,
    );
  }

  it("calls the handler when pressed", () => {
    const onSendSignInLink = vi.fn();
    renderWithLink({ onSendSignInLink });

    fireEvent.click(screen.getByRole("button", { name: /sign-in link/i }));

    expect(onSendSignInLink).toHaveBeenCalledOnce();
  });

  it("also reports the click, so the gate keeps its numerator", () => {
    // account_prompt_clicked is fired by the container from this same press —
    // this file may not call track() — and it is read against the once-per-session
    // account_prompt_shown. Sending the link without reporting the click would
    // leave the gate's conversion rate reading zero.
    const onAccountPrompt = vi.fn();
    renderWithLink({ onAccountPrompt });

    fireEvent.click(screen.getByRole("button", { name: /sign-in link/i }));

    expect(onAccountPrompt).toHaveBeenCalledOnce();
  });

  it("does NOT re-report the click when the subbie retries a failed send", () => {
    // account_prompt_clicked is the gate's NUMERATOR and account_prompt_shown, its
    // denominator, fires at most once per calculator session. Both `rateLimited`
    // and `error` deliberately keep the button, and their copy asks the subbie to
    // try again — so a rate-limited hour would otherwise report several clicks
    // against one "shown" and let the gate's conversion exceed 100%. The retry is
    // our copy's own instruction, not a second decision to take the account.
    for (const signInLinkState of [
      { kind: "rateLimited" },
      { kind: "error" },
    ] as SignInLinkState[]) {
      const onAccountPrompt = vi.fn();
      const onSendSignInLink = vi.fn();
      renderWithLink({ onAccountPrompt, onSendSignInLink, signInLinkState });

      fireEvent.click(screen.getByRole("button", { name: /sign-in link/i }));

      // The send still happens — the subbie asked for it and there is nothing in
      // the inbox yet. Only the report is suppressed.
      expect(onSendSignInLink, signInLinkState.kind).toHaveBeenCalledOnce();
      expect(onAccountPrompt, signInLinkState.kind).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("says it is sending, and cannot be pressed twice", () => {
    const onSendSignInLink = vi.fn();
    renderWithLink({ onSendSignInLink, signInLinkState: { kind: "sending" } });

    const button = screen.getByRole("button", {
      name: /sending/i,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onSendSignInLink).not.toHaveBeenCalled();
  });

  it("confirms once sent, naming the junk folder and the masked address", () => {
    // Outlook junks Quibo's auth mail at SCL 5 despite SPF/DKIM/DMARC passing, and
    // subbies are heavy Hotmail/Outlook users — so the folder is named explicitly,
    // exactly as NextStepsPanel does it. The masked address is what lets someone
    // who gave a stale one tell immediately rather than waiting on mail.
    renderWithLink({
      signInLinkState: { kind: "sent", maskedEmail: "d••••@hotmail.co.uk" },
    });

    expect(screen.getByText(/check your email/i)).toBeTruthy();
    expect(screen.getByText(/d••••@hotmail.co.uk/)).toBeTruthy();
    expect(screen.getByText(/junk folder/i)).toBeTruthy();
  });

  it("still confirms sensibly when the route named no address", () => {
    // An unknown, expired or revoked token gets the same non-distinguishing
    // { ok: true, maskedEmail: null } as a good one, so this state has to render
    // with nothing to show.
    renderWithLink({ signInLinkState: { kind: "sent", maskedEmail: null } });

    expect(screen.getByText(/check your email/i)).toBeTruthy();
  });

  it("cannot be pressed a second time once the link is sent", () => {
    // A second press spends another of the 30 auth emails an hour, project-wide and
    // shared with staff /login, and double-counts account_prompt_clicked — the
    // gate's numerator. The link is already in their inbox; the next step is to
    // open it, not to ask again. NextStepsPanel replaces its button for the same
    // reason.
    const onSendSignInLink = vi.fn();
    renderWithLink({
      onSendSignInLink,
      signInLinkState: { kind: "sent", maskedEmail: null },
    });

    expect(screen.queryByRole("button", { name: /sign-in link/i })).toBeNull();
    expect(onSendSignInLink).not.toHaveBeenCalled();
  });

  it("keeps the button live when sending failed or was rate-limited", () => {
    // The opposite of the case above: both of those say "try again", and nothing is
    // waiting in the inbox to try instead, so removing the button would leave the
    // subbie with advice and no way to take it.
    for (const signInLinkState of [
      { kind: "rateLimited" },
      { kind: "error" },
    ] as SignInLinkState[]) {
      renderWithLink({ signInLinkState });
      expect(
        screen.getByRole("button", { name: /sign-in link/i }),
        signInLinkState.kind,
      ).toBeTruthy();
      cleanup();
    }
  });

  it("claims no session in ANY state, nor when there is no account", () => {
    // The one constraint that holds across every render of this screen: capture
    // mints NO session, so signing in still costs a click on an emailed link. The
    // base-screen assertions elsewhere in this file only cover the untouched
    // render — every string added by the send flow needs the same guard, or a
    // phrasing like "the link signs you straight in" walks back in unnoticed.
    for (const signInLinkState of [
      { kind: "idle" },
      { kind: "sending" },
      { kind: "sent", maskedEmail: "d••••@hotmail.co.uk" },
      { kind: "sent", maskedEmail: null },
      { kind: "rateLimited" },
      { kind: "error" },
    ] as SignInLinkState[]) {
      renderWithLink({ signInLinkState });
      const label = JSON.stringify(signInLinkState);
      expect(screen.queryByText(/signed in/i), label).toBeNull();
      expect(screen.queryByText(/logged in/i), label).toBeNull();
      cleanup();
    }

    // And the account-not-ready render, whose fallback copy is a different string.
    render(<DoneStep onFileHelp={() => {}} accountsEnabled={true} />);
    expect(screen.queryByText(/signed in/i)).toBeNull();
    expect(screen.queryByText(/logged in/i)).toBeNull();
  });

  it("tells a rate-limited subbie to wait, not that something broke", () => {
    // GoTrue caps auth email at 30/hour project-wide and shares it with /login, so
    // a busy hour of captures can reach it. "Something went wrong" would send
    // someone to support over a problem that clears itself within the hour — which
    // is why rateLimited is its own state rather than folded into error.
    renderWithLink({ signInLinkState: { kind: "rateLimited" } });

    expect(screen.getByText(/try again/i)).toBeTruthy();
    expect(screen.queryByText(/went wrong/i)).toBeNull();
  });

  it("owns up to a failure without blaming the subbie", () => {
    renderWithLink({ signInLinkState: { kind: "error" } });

    expect(screen.getByRole("alert").textContent).toMatch(/couldn.t send/i);
  });

  it("hides the button entirely when there is no token to send against", () => {
    // The route is authenticated by the upload token alone, so with no token there
    // is nothing to press. Better absent than present-and-broken: a reload on the
    // done screen loses the token (it is a credential and is never persisted), and
    // those subbies sign in from /login instead.
    render(
      <DoneStep
        onFileHelp={() => {}}
        accountsEnabled={true}
        accountReady={true}
      />,
    );

    expect(screen.queryByRole("button", { name: /sign-in link/i })).toBeNull();
  });

  it("offers nothing to send while accounts are dark", () => {
    // CUSTOMER_DASHBOARD_ENABLED unset means /auth/callback and /dashboard both
    // 404, so the email would be a real promise to a destination that does not
    // exist — the route refuses it server-side too.
    render(
      <DoneStep
        onFileHelp={() => {}}
        accountReady={true}
        onSendSignInLink={() => {}}
      />,
    );

    expect(screen.queryByRole("button", { name: /sign-in link/i })).toBeNull();
  });
});

/**
 * The "where is my case, file by file?" slot.
 *
 * A ReactNode rather than a lead id, so this file stays presentational: the fetch,
 * the lead id and the failure handling live with whichever component the container
 * passes in (currently `ParseProgressList` — the coarse position that used to live
 * here as `DoneCaseProgress` is now the `JourneyRailClient` rail at the top of the
 * calculator's Card instead).
 */
describe("DoneStep — the case-progress slot", () => {
  it("renders whatever progress panel it is handed", () => {
    render(
      <DoneStep onFileHelp={vi.fn()} progress={<p>where your case is</p>} />,
    );
    expect(screen.getByText("where your case is")).toBeTruthy();
  });

  it("renders no progress region when handed none", () => {
    render(<DoneStep onFileHelp={vi.fn()} />);
    expect(screen.queryByTestId("done-progress")).toBeNull();
  });

  it("keeps the progress panel and the sign-in CTA independent", () => {
    // The panel must never stand IN PLACE OF the CTA: `account_prompt_shown` counts
    // offers that were drawn, so a panel that suppressed the button would silently
    // change the denominator of the gate's conversion rate.
    render(
      <DoneStep
        onFileHelp={vi.fn()}
        accountsEnabled
        accountReady
        onSendSignInLink={vi.fn()}
        progress={<p>where your case is</p>}
      />,
    );
    expect(screen.getByText("where your case is")).toBeTruthy();
    expect(screen.getByRole("button", { name: /sign-in link/i })).toBeTruthy();
  });

  it("still claims no session, with the panel present", () => {
    // The panel says where the case is; it must not be read as having signed
    // anybody in. NO SESSION IS MINTED AT CAPTURE — the same rule the rest of this
    // file pins, re-checked with the new region on screen.
    render(
      <DoneStep
        onFileHelp={vi.fn()}
        accountsEnabled
        accountReady
        onSendSignInLink={vi.fn()}
        progress={<p>where your case is</p>}
      />,
    );
    expect(screen.queryByText(/you.re signed in/i)).toBeNull();
    expect(screen.queryByText(/logged in/i)).toBeNull();
  });
});

/**
 * A real subbie hit the pre-Task-6 version of this screen after the browser back
 * arrow dropped them out of the tokenised journey, and could not tell what to do:
 * "im not sure what we are meant to do on this page", and of the only control he
 * could see (the sign-in link, grey by design — see the module's Button variant),
 * "i mean, not a yellow one". These tests pin the fix: a probe against the token
 * (Task 5's `/api/upload/resume-target`) decides which of two endings renders, and
 * the probe degrading to the sign-in fallback rather than to nothing.
 */
describe("DoneStep: the ending", () => {
  const answerProbe = (hasToken: boolean) =>
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ hasToken }) }),
    );

  it("offers a form back to the upload page when a token exists", async () => {
    answerProbe(true);
    render(<DoneStep onFileHelp={vi.fn()} leadId="lead-1" />);

    const cta = await screen.findByRole("button", {
      name: /pick up where you left off/i,
    });
    const form = cta.closest("form");
    // A real form POST, so the browser performs a document navigation and the
    // token stays out of JavaScript.
    expect(form?.getAttribute("action")).toBe("/upload/resume");
    expect(form?.getAttribute("method")?.toLowerCase()).toBe("post");
  });

  it("falls back to the sign-in link when no token exists", async () => {
    answerProbe(false);
    render(
      <DoneStep
        onFileHelp={vi.fn()}
        leadId="lead-1"
        accountsEnabled={true}
        accountReady={true}
        onSendSignInLink={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /pick up where you left off/i }),
      ).toBeNull(),
    );
    // The real accessible name is "Email me a sign-in link" — hyphenated, not
    // "sign in" — see the module's onSendSignInLink button.
    expect(screen.getByRole("button", { name: /sign-in link/i })).toBeDefined();
  });

  it("falls back to the sign-in link when the probe fails", async () => {
    // Degrade to a working ending, never to no ending: an empty ending is the
    // defect being fixed here.
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    render(
      <DoneStep
        onFileHelp={vi.fn()}
        leadId="lead-1"
        accountsEnabled={true}
        accountReady={true}
        onSendSignInLink={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /sign-in link/i }),
      ).toBeDefined(),
    );
  });

  it("never renders the forbidden waiting copy", async () => {
    answerProbe(true);
    const { container } = render(
      <DoneStep onFileHelp={vi.fn()} leadId="lead-1" />,
    );

    await screen.findByRole("button", { name: /pick up where you left off/i });
    expect(container.textContent).not.toMatch(/keep this tab open/i);
    expect(container.textContent).not.toContain("—");
  });

  it("shows neither ending while the probe is still in flight", () => {
    // A never-resolving fetch keeps `hasToken` at its initial `null` — pinning
    // that the loading state renders neither ending rather than flashing the
    // wrong one first.
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise(() => {})));
    render(
      <DoneStep
        onFileHelp={vi.fn()}
        leadId="lead-1"
        accountsEnabled={true}
        accountReady={true}
        onSendSignInLink={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /pick up where you left off/i }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /sign-in link/i })).toBeNull();
  });

  it("hides the sign-in link when a token exists, even though it would otherwise render", async () => {
    // The account props here are exactly the three conditions that would draw
    // the sign-in-link CTA on its own (see the module's onSendSignInLink
    // button) — supplying them is what makes this test actually exercise the
    // hasToken===false gate, rather than passing because the button was never
    // eligible in the first place. Two CTAs answering "what do I do now" at
    // once is precisely the confusing ending this task exists to remove.
    answerProbe(true);
    render(
      <DoneStep
        onFileHelp={vi.fn()}
        leadId="lead-1"
        accountsEnabled={true}
        accountReady={true}
        onSendSignInLink={vi.fn()}
      />,
    );

    await screen.findByRole("button", { name: /pick up where you left off/i });
    expect(screen.queryByRole("button", { name: /sign-in link/i })).toBeNull();
  });

  it("renders the new headline and lead paragraph", async () => {
    // The copy was changed to make the screen true in every state: a subbie
    // reading "we are reading your statements now" after skipping both upload
    // steps would be mislead. This test pins the actual copy against regression.
    answerProbe(false);
    render(<DoneStep onFileHelp={vi.fn()} leadId="lead-1" />);

    expect(
      screen.getByRole("heading", { name: /Got it, we have your details/i }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /We will work out exactly what you are owed as a subcontractor/i,
      ),
    ).toBeTruthy();
  });

  it("makes no claim about documents being processed when none were uploaded", async () => {
    // The regression guard: an earlier draft wrongly claimed "we are reading
    // your statements now", which is false when a subbie skipped both upload
    // steps or when a capture returned no lead id. This test covers the zero-upload
    // case explicitly.
    render(<DoneStep onFileHelp={vi.fn()} />);

    // Wait for the effect to resolve (leadId is absent, so it sets hasToken to false
    // immediately, rendering the sign-in fallback)
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.queryByText(/reading.*statements/i)).toBeNull();
    expect(screen.queryByText(/documents/i)).toBeNull();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });
});
