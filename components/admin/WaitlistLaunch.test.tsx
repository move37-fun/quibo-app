// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WaitlistLaunch } from "./WaitlistLaunch";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const summary = { pending: 3, sending: 0, sent: 0, held: 0 };

describe("WaitlistLaunch", () => {
  it("explains the launch gates and disables the send action", () => {
    render(
      <WaitlistLaunch
        summary={summary}
        readiness={{ ready: false, reasons: ["launch_price_unset"] }}
        reviewCases={[]}
        metaConfigured={false}
        asOf={0}
      />,
    );
    expect(screen.getByText("Set a positive launch price.")).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: /send next batch/i,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      screen.getByText(/Meta conversion measurement is not fully configured/),
    ).toBeTruthy();
  });

  it("offers a bounded staff action once every launch gate is ready", () => {
    render(
      <WaitlistLaunch
        summary={summary}
        readiness={{ ready: true, reasons: [] }}
        reviewCases={[]}
        metaConfigured={true}
        asOf={0}
      />,
    );
    expect(
      (
        screen.getByRole("button", {
          name: /send next batch/i,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });
});
