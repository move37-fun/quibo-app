// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ReturnOfferDetails } from "./ReturnOfferDetails";

afterEach(cleanup);
it.each([false, true])(
  "describes a negative calculation as money due, paid=%s",
  (paid) => {
    render(<ReturnOfferDetails refundPence={-100000} paid={paid} />);
    expect(
      screen.getByRole("heading", { name: "Your calculated balance due" }),
    ).toBeTruthy();
    expect(screen.getByText("£1,000.00")).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "Your calculated refund" }),
    ).toBeNull();
    expect(
      screen.getByText(/HMRC decides your final tax liability/),
    ).toBeTruthy();
    expect(screen.queryByText("£99") !== null).toBe(!paid);
    expect(
      screen.queryByRole("heading", {
        name: "Your filing table and guide include",
      }) !== null,
    ).toBe(!paid);
  },
);
