// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { OverviewActivityCards } from "./OverviewActivityCards";

afterEach(cleanup);
const counts = {
  leads: 42,
  cis_files: 1234,
  statement_batches: 36,
  payments: 12,
  return_declarations: 8,
  contact_enquiries: 5,
  whatsapp_messages: 60,
};

it("groups all six record counts into readable cards with separate navigation", () => {
  render(<OverviewActivityCards counts={counts} />);
  const documents = screen.getByRole("group", { name: "Documents" });
  expect(within(documents).getByText("1,234")).toBeTruthy();
  expect(within(documents).getByText("36")).toBeTruthy();
  expect(within(documents).getByText("Bank and card batches")).toBeTruthy();
  expect(
    within(documents)
      .getByRole("link", { name: "View documents" })
      .getAttribute("href"),
  ).toBe("/admin/documents");
  const filing = screen.getByRole("group", { name: "Filing" });
  expect(within(filing).getByText("12")).toBeTruthy();
  expect(within(filing).getByText("8")).toBeTruthy();
  const contact = screen.getByRole("group", { name: "Customer contact" });
  expect(within(contact).getByText("5")).toBeTruthy();
  expect(within(contact).getByText("60")).toBeTruthy();
  expect(within(contact).getByText("WhatsApp and SMS")).toBeTruthy();
  for (const [name, href] of [
    ["View payments", "/admin/payments"],
    ["View declarations", "/admin/return-declarations"],
    ["View enquiries", "/admin/contact-enquiries"],
    ["Open messaging", "/admin/whatsapp"],
  ]) {
    expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(href);
  }
  for (const link of screen.getAllByRole("link"))
    expect(link.querySelector("dd")).toBeNull();
});

it("distinguishes unavailable metrics from zero and keeps the other records accessible", () => {
  render(
    <OverviewActivityCards
      counts={{ ...counts, cis_files: null, statement_batches: 0 }}
    />,
  );
  const documents = screen.getByRole("group", { name: "Documents" });
  expect(within(documents).getByText("Unavailable")).toBeTruthy();
  expect(within(documents).getByText("0")).toBeTruthy();
  expect(
    within(documents).getByRole("link", { name: "View documents" }),
  ).toBeTruthy();
  expect(screen.getByText("60")).toBeTruthy();
});
