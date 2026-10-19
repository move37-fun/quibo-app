// @vitest-environment jsdom
import "@/test/dom-stubs";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ profiles: vi.fn(), requireAdmin: vi.fn() }));
vi.mock("@/lib/admin/admins", () => ({ listProfiles: mocks.profiles }));
vi.mock("@/lib/admin/session", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import Page from "./page";

afterEach(cleanup);

const profile = (id: string, role: string) => ({
  id,
  role,
  display_name: id,
  email: `${id}@example.com`,
  created_at: null,
  invited_by: null,
  avatar_url: null,
});

it("names the page Users and preserves access safeguards from the entire profile list", async () => {
  mocks.requireAdmin.mockResolvedValue({ profile: { id: "self" } });
  mocks.profiles.mockResolvedValue([
    profile("self", "admin"),
    profile("colleague", "admin"),
    profile("customer", "user"),
  ]);
  render(await Page());
  expect(screen.getByRole("heading", { name: "Users" })).toBeTruthy();
  expect(screen.getByText("3 of 3 users")).toBeTruthy();
  expect(screen.getByText("You: ask another admin")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Remove admin" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Make admin" })).toBeTruthy();
});

it("preserves the last-admin guard independently of the viewing actor", async () => {
  mocks.requireAdmin.mockResolvedValue({ profile: { id: "viewer" } });
  mocks.profiles.mockResolvedValue([
    profile("last-admin", "admin"),
    profile("customer", "user"),
  ]);
  render(await Page());
  expect(screen.getByText("Last admin")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Remove admin" })).toBeNull();
});
