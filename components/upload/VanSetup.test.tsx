// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { VanSetup } from "./VanSetup";

afterEach(cleanup);

describe("VanSetup", () => {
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
