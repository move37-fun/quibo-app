// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VanSetup } from "./VanSetup";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

afterEach(cleanup);

describe("VanSetup", () => {
  it("shows only the opening question until the user chooses an answer", () => {
    const { container } = render(
      <VanSetup
        ownership={{ kind: "token", token: "test-token" }}
        van={null}
        decided={false}
        privateUsePercent={null}
        details={null}
        taxYear="2025/26"
        embedded
      />,
    );
    expect(container.querySelector('[data-slot="card"]')?.className).toContain(
      "rounded-none",
    );
    expect(container.querySelector('[data-slot="card"]')?.className).toContain(
      "overflow-visible",
    );
    expect(
      container.querySelector('[data-slot="card"]')?.className,
    ).not.toContain("rounded-xl");
    expect(screen.getByText("Do you use a van for work?")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "No" }));
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("shows the work percentage after Yes and turns 0% into No", () => {
    render(
      <VanSetup
        ownership={{ kind: "token", token: "test-token" }}
        van={null}
        decided={false}
        privateUsePercent={null}
        details={null}
        taxYear="2025/26"
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
    expect(screen.queryByLabelText(/What do you call your van/)).toBeNull();
    const percent = screen.getByRole("spinbutton", {
      name: "What percentage do you use your van for work?",
    });
    expect(percent.getAttribute("value")).toBe("100");
    fireEvent.change(percent, { target: { value: "0" } });
    expect(
      screen.getByRole("radio", { name: "No" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });
});
