// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { MissingMerchantsNotice } from "./MissingMerchantsNotice";

afterEach(cleanup);

it("presents missing merchant guidance as an informational note", () => {
  render(<MissingMerchantsNotice missingMerchantKeys={["unknown-merchant"]} />);

  const note = screen.getByRole("note");
  expect(note.textContent).toContain("We couldn't place 1 business you paid");
  expect(note.querySelector("svg[aria-hidden=true]")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});
