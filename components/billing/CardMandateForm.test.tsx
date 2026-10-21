// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CardMandateForm } from "./CardMandateForm";

const paymentElement = vi.hoisted(() => vi.fn());
const confirmSetup = vi.hoisted(() => vi.fn());
vi.mock("@stripe/stripe-js/pure", () => ({
  loadStripe: () => Promise.resolve({}),
}));
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: React.ReactNode }) => children,
  PaymentElement: (props: unknown) => {
    paymentElement(props);
    return <div />;
  },
  useStripe: () => ({ confirmSetup }),
  useElements: () => ({}),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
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
      layout: "tabs",
      terms: { card: "never" },
      paymentMethodOrder: ["card"],
      wallets: { applePay: "never", googlePay: "never", link: "never" },
    },
  });
  const disclosure = screen.getByText(/Saving your card does not take payment/);
  expect(disclosure.tagName).toBe("P");
  expect(disclosure.textContent).toContain("MOVE37 QUIBO");
});

it("saves and pays on one click, keeping the priced button busy until payment settles", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      json: async () => ({
        ok: true,
        clientSecret: "fixture",
        publishableKey: "pk_test_fixture",
        paymentId: "exact-payment",
        amountPence: 9900,
      }),
    }),
  );
  let confirmCard!: (result: object) => void;
  confirmSetup.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        confirmCard = resolve;
      }),
  );
  let finish!: () => void;
  const onPay = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  render(
    <CardMandateForm
      ownership={{ kind: "token", token: "fixture" }}
      claimPence={100000}
      onPay={onPay}
    />,
  );
  const button = await screen.findByRole("button", {
    name: "Pay £99 and open my filing guide",
  });
  const disclosure = screen.getByText(/By clicking Pay, you authorise Quibo/);
  expect(disclosure.tagName).toBe("P");
  expect(disclosure.textContent).toContain("save your card");
  expect(disclosure.textContent).toContain("one-off payment of £99");
  expect(disclosure.textContent).toContain("There is no subscription.");
  expect(disclosure.textContent).toContain("MOVE37 QUIBO");
  fireEvent.click(button);
  expect(onPay).not.toHaveBeenCalled();
  expect(button.getAttribute("aria-busy")).toBe("true");
  await act(async () => confirmCard({}));
  await waitFor(() =>
    expect(onPay).toHaveBeenCalledWith("exact-payment", 9900),
  );
  expect(button.getAttribute("aria-busy")).toBe("true");
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(button.querySelector("svg.animate-spin")).toBeTruthy();
  const form = button.closest("form");
  if (!form) throw new Error("Missing card form");
  fireEvent.submit(form);
  expect(confirmSetup).toHaveBeenCalledTimes(1);
  expect(onPay).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(button.getAttribute("aria-busy")).toBe("false");
});

it("does not charge when Stripe rejects the card and allows correction", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      json: async () => ({
        ok: true,
        clientSecret: "fixture",
        publishableKey: "pk_test_fixture",
        paymentId: "exact-payment",
        amountPence: 9900,
      }),
    }),
  );
  confirmSetup.mockResolvedValue({
    error: { message: "Your card was declined." },
  });
  const onPay = vi.fn();
  render(
    <CardMandateForm
      ownership={{ kind: "token", token: "fixture" }}
      claimPence={100000}
      onPay={onPay}
    />,
  );
  const button = await screen.findByRole("button", {
    name: "Pay £99 and open my filing guide",
  });
  fireEvent.click(button);
  await screen.findByText("Your card was declined.");
  expect(onPay).not.toHaveBeenCalled();
  expect((button as HTMLButtonElement).disabled).toBe(false);
  confirmSetup.mockResolvedValue({});
  fireEvent.click(button);
  await waitFor(() => expect(onPay).toHaveBeenCalledTimes(1));
});

it("saves and pays on one click, keeping the priced button busy until payment settles", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      json: async () => ({
        ok: true,
        clientSecret: "fixture",
        publishableKey: "pk_test_fixture",
        paymentId: "exact-payment",
        amountPence: 9900,
      }),
    }),
  );
  let confirmCard!: (result: object) => void;
  confirmSetup.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        confirmCard = resolve;
      }),
  );
  let finish!: () => void;
  const onPay = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  render(
    <CardMandateForm
      ownership={{ kind: "token", token: "fixture" }}
      claimPence={100000}
      onPay={onPay}
    />,
  );
  const button = await screen.findByRole("button", {
    name: "Pay £99 and open my filing guide",
  });
  fireEvent.click(button);
  expect(onPay).not.toHaveBeenCalled();
  expect(button.getAttribute("aria-busy")).toBe("true");
  await act(async () => confirmCard({}));
  await waitFor(() =>
    expect(onPay).toHaveBeenCalledWith("exact-payment", 9900),
  );
  expect(button.getAttribute("aria-busy")).toBe("true");
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(button.querySelector("svg.animate-spin")).toBeTruthy();
  const form = button.closest("form");
  if (!form) throw new Error("Missing card form");
  fireEvent.submit(form);
  expect(confirmSetup).toHaveBeenCalledTimes(1);
  expect(onPay).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(button.getAttribute("aria-busy")).toBe("false");
});

it("does not charge when Stripe rejects the card and allows correction", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      json: async () => ({
        ok: true,
        clientSecret: "fixture",
        publishableKey: "pk_test_fixture",
        paymentId: "exact-payment",
        amountPence: 9900,
      }),
    }),
  );
  confirmSetup.mockResolvedValue({
    error: { message: "Your card was declined." },
  });
  const onPay = vi.fn();
  render(
    <CardMandateForm
      ownership={{ kind: "token", token: "fixture" }}
      claimPence={100000}
      onPay={onPay}
    />,
  );
  const button = await screen.findByRole("button", {
    name: "Pay £99 and open my filing guide",
  });
  fireEvent.click(button);
  await screen.findByText("Your card was declined.");
  expect(onPay).not.toHaveBeenCalled();
  expect((button as HTMLButtonElement).disabled).toBe(false);
  confirmSetup.mockResolvedValue({});
  fireEvent.click(button);
  await waitFor(() => expect(onPay).toHaveBeenCalledTimes(1));
});
