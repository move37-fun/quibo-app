// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const createAuthBrowserClient = vi.fn();
vi.mock("@/lib/supabase/auth-browser", () => ({
  createAuthBrowserClient: (...args: unknown[]) =>
    createAuthBrowserClient(...args),
}));

import { LoginForm } from "./LoginForm";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  createAuthBrowserClient.mockClear();
});

it("uses the staff-only API in waitlist mode without asking Supabase auth from the browser", async () => {
  const fetchMock = vi.fn(
    async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  render(
    <LoginForm
      url="https://example.supabase.co"
      anonKey="anon"
      accountsEnabled={false}
      staffOnly
    />,
  );
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "staff@example.com" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: /email me a sign-in link/i }),
  );
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/staff-sign-in",
      expect.objectContaining({ method: "POST" }),
    ),
  );
  expect(createAuthBrowserClient).not.toHaveBeenCalled();
});
