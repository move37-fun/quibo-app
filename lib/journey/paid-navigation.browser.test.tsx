// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { createPaidNavigationGuard } from "./paid-navigation";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

it("keeps paid route protection after the Form component unmounts", () => {
  const navigate = vi.fn();
  const guard = createPaidNavigationGuard(window, document, navigate);
  function PaidForm() {
    useEffect(() => {
      guard.remember({ kind: "token", token: "own" });
    }, []);
    return null;
  }
  const form = render(<PaidForm />);
  form.unmount();
  window.history.replaceState(null, "", "/upload/own/questions");
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(navigate).toHaveBeenCalledWith("/upload/own/return");
  navigate.mockClear();
  window.dispatchEvent(new Event("pageshow"));
  expect(navigate).toHaveBeenCalledWith("/upload/own/return");
  guard.dispose();
});

it("redirects paid step links while allowing unrelated cases", () => {
  const navigate = vi.fn();
  const guard = createPaidNavigationGuard(window, document, navigate);
  guard.remember({ kind: "token", token: "own" });
  const link = document.createElement("a");
  link.href = "/upload/own/documents";
  document.body.append(link);
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  link.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(navigate).toHaveBeenCalledWith("/upload/own/return");
  navigate.mockClear();
  window.history.replaceState(null, "", "/upload/other/questions");
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(navigate).not.toHaveBeenCalled();
  link.remove();
  guard.dispose();
});
