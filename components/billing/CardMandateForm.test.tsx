// @vitest-environment jsdom
import { render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CardMandateForm } from "./CardMandateForm";

const paymentElement = vi.hoisted(() => vi.fn());
vi.mock("@stripe/stripe-js/pure", () => ({
  loadStripe: () => Promise.resolve({}),
}));
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: React.ReactNode }) => children,
  PaymentElement: (props: unknown) => {
    paymentElement(props);
    return <div />;
  },
  useStripe: () => ({}),
  useElements: () => ({}),
}));
afterEach(() => {
  vi.unstubAllGlobals();
});

it("opens card entry immediately without wallet alternatives", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      json: async () => ({
        ok: true,
        clientSecret: "fixture",
        publishableKey: "pk_test_fixture",
        paymentId: "fixture",
        amountPence: 9900,
      }),
    }),
  );
  render(
    <CardMandateForm
      ownership={{ kind: "token", token: "fixture" }}
      claimPence={100000}
    />,
  );
  await waitFor(() => expect(paymentElement).toHaveBeenCalled());
  expect(paymentElement.mock.lastCall?.[0]).toMatchObject({
    options: {
      layout: { type: "accordion", defaultCollapsed: false, radios: "never" },
      paymentMethodOrder: ["card"],
      wallets: { applePay: "never", googlePay: "never", link: "never" },
    },
  });
});
