// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuestionsFormNavigation } from "@/components/dashboard/QuestionsFormNavigation";
import { chooseSelectOption } from "@/test/select-option";
import { VanSetup } from "./VanSetup";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ vehicleId: "van-1" }), { status: 201 }),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("VanSetup", () => {
  it("asks who finances the van after Yes and saves the provider without an outright purchase", async () => {
    render(
      <VanSetup
        ownership={{ kind: "token", token: "tok" }}
        van={{ id: "van-1", label: "Specimen van", kind: "van" }}
        decided
        privateUsePercent={20}
        details={null}
        taxYear="2025/26"
        embedded
      />,
    );
    expect(screen.queryByLabelText("Who is the finance with?")).toBeNull();
    fireEvent.click(
      within(
        screen.getByRole("radiogroup", { name: "Is the van on finance?" }),
      ).getByRole("radio", { name: "Yes" }),
    );
    const provider = screen.getByLabelText("Who is the finance with?");
    fireEvent.change(provider, { target: { value: "Cairnbridge Fleet" } });
    fireEvent.blur(provider);
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(
      JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)).answer,
    ).toMatchObject({
      kind: "van_details",
      onFinance: true,
      financeProvider: "Cairnbridge Fleet",
      purchasePence: null,
    });
    expect(screen.queryByLabelText("How much did you pay for it?")).toBeNull();
  });
  it("saves outright purchase details after a valid price is blurred", async () => {
    render(
      <VanSetup
        ownership={{ kind: "token", token: "test-token" }}
        van={{ id: "van-1", label: "Van", kind: "van" }}
        decided
        privateUsePercent={0}
        details={null}
        taxYear="2025/26"
        embedded
      />,
    );
    fireEvent.click(
      within(
        screen.getByRole("radiogroup", { name: "Is the van on finance?" }),
      ).getByRole("radio", { name: "No" }),
    );
    await chooseSelectOption(screen.getByRole("combobox"), "May 2025");
    const price = screen.getByLabelText("How much did you pay for it?");
    fireEvent.change(price, { target: { value: "7000.25" } });
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.blur(price);
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(
      JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)).answer,
    ).toEqual({
      questionId: "van_details:van-1",
      kind: "van_details",
      vehicleId: "van-1",
      onFinance: false,
      financeProvider: null,
      boughtMonth: "2025-05",
      purchasePence: 700025,
    });
  });

  it("highlights invalid van details and blocks the Form link", async () => {
    const blocked = vi.fn();
    render(
      <QuestionsFormNavigation formHref="/upload/tok/return">
        <a
          href="/upload/tok/return"
          onClick={(event) => {
            blocked(event.defaultPrevented);
            event.preventDefault();
          }}
        >
          Form
        </a>
        <VanSetup
          ownership={{ kind: "token", token: "tok" }}
          van={{ id: "van-1", label: "Van", kind: "van" }}
          decided
          privateUsePercent={0}
          details={null}
          taxYear="2025/26"
          embedded
        />
      </QuestionsFormNavigation>,
    );
    const percent = screen.getByRole("spinbutton");
    fireEvent.change(percent, { target: { value: "101" } });
    fireEvent.click(screen.getByRole("link", { name: "Form" }));
    expect(blocked).toHaveBeenCalledWith(true);
    expect(
      document
        .getElementById("validation-van-share")
        ?.getAttribute("data-form-invalid"),
    ).toBe("true");
    expect(
      document
        .getElementById("validation-van-finance")
        ?.getAttribute("data-form-invalid"),
    ).toBe("true");
    expect(screen.getByRole("alert").textContent).toMatch(/percentage/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports a failed autosave and retries it without a Save button", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
    render(
      <VanSetup
        ownership={{ kind: "token", token: "tok" }}
        van={null}
        decided={false}
        privateUsePercent={null}
        details={null}
        taxYear="2025/26"
        embedded
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "No" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/couldn't save/),
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry van details" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
  it("automatically saves No without a Save button", async () => {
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
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(
      JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)).answer,
    ).toEqual({
      questionId: "vehicle_roster",
      kind: "vehicle_roster",
      vehicles: [],
    });
  });

  it("automatically saves Yes and its work share using the returned vehicle id", async () => {
    render(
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
    fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(
      JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body)).answer,
    ).toEqual({
      questionId: "vehicle_private_use:van-1",
      kind: "vehicle_private_use",
      vehicleId: "van-1",
      privateUsePercent: 0,
    });
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("shows finance immediately and saves an answer entered before the van id returns", async () => {
    let resolveRoster!: (response: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveRoster = resolve;
        }),
    );
    render(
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

    fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
    const finance = screen.getByRole("radiogroup", {
      name: "Is the van on finance?",
    });
    fireEvent.click(within(finance).getByRole("radio", { name: "Yes" }));
    const provider = screen.getByLabelText("Who is the finance with?");
    fireEvent.change(provider, { target: { value: "Cairnbridge Fleet" } });
    fireEvent.blur(provider);
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());

    resolveRoster(
      new Response(JSON.stringify({ vehicleId: "van-1" }), { status: 201 }),
    );
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(
      JSON.parse(String(vi.mocked(fetch).mock.calls[2][1]?.body)).answer,
    ).toMatchObject({
      questionId: "van_details:van-1",
      kind: "van_details",
      onFinance: true,
      financeProvider: "Cairnbridge Fleet",
    });
  });

  it("saves a valid work-share correction on blur and rejects invalid percentages", async () => {
    render(
      <VanSetup
        ownership={{ kind: "token", token: "test-token" }}
        van={{ id: "van-1", kind: "van", label: "Van" }}
        decided
        privateUsePercent={0}
        details={null}
        taxYear="2025/26"
        embedded
      />,
    );
    const percent = screen.getByRole("spinbutton");
    fireEvent.change(percent, { target: { value: "101" } });
    fireEvent.blur(percent);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/percentage/),
    );
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.change(percent, { target: { value: "60" } });
    fireEvent.blur(percent);
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(
      JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)).answer
        .privateUsePercent,
    ).toBe(40);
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
