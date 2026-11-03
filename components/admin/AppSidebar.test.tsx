// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "./AppSidebar";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin/whatsapp" }));

afterEach(cleanup);

it("keeps Quibo's groups and count while using the template's filled active state", () => {
  render(
    <SidebarProvider>
      <AppSidebar awaitingReplyCount={3} />
    </SidebarProvider>,
  );
  expect(screen.getByText("Platform")).toBeTruthy();
  expect(screen.getByText("Access")).toBeTruthy();
  expect(
    screen.getByRole("status", { name: "3 threads awaiting a reply" }),
  ).toBeTruthy();
  expect(screen.getByRole("link", { name: /Messaging/ }).className).toContain(
    "data-active:bg-primary/10",
  );
});

it("offers Records destinations in a collapsed desktop flyout", () => {
  render(
    <SidebarProvider defaultOpen={false}>
      <AppSidebar />
    </SidebarProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Records" }));
  expect(screen.getByRole("menu")).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "Documents" })).toBeTruthy();
});

it("expands Records inline when the sidebar is open", () => {
  render(
    <SidebarProvider>
      <AppSidebar />
    </SidebarProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Records" }));
  const auditLink = screen.getByRole("link", { name: "Audit log" });
  expect(auditLink).toBeTruthy();
  expect(auditLink.querySelector("svg")).toBeNull();
});
