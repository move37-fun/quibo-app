// @vitest-environment jsdom

/**
 * The customer flow needs larger controls than base-nova's dense h-8 default. Before
 * this variant existed, every call site patched it with className="h-11 w-full", which
 * grew the box while padding, font size and icon size stayed at their h-8 values — the
 * stretched look this variant exists to fix.
 *
 * These assert the `data-size` contract, not Tailwind class strings: the classes are
 * keyed off the attribute, so the attribute is the API.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

afterEach(cleanup);

describe("the lg size scale", () => {
  it("defaults Input to the dense size", () => {
    render(<Input aria-label="dense" />);
    expect(screen.getByLabelText("dense").getAttribute("data-size")).toBe(
      "default",
    );
  });

  it("marks a large Input", () => {
    render(<Input size="lg" aria-label="large" />);
    expect(screen.getByLabelText("large").getAttribute("data-size")).toBe("lg");
  });

  it("marks a large Textarea", () => {
    render(<Textarea size="lg" aria-label="large area" />);
    expect(screen.getByLabelText("large area").getAttribute("data-size")).toBe(
      "lg",
    );
  });

  it("marks a large SelectTrigger", () => {
    render(
      <Select>
        <SelectTrigger size="lg" aria-label="large select">
          <SelectValue placeholder="Pick one" />
        </SelectTrigger>
      </Select>,
    );
    expect(
      screen.getByLabelText("large select").getAttribute("data-size"),
    ).toBe("lg");
  });
});

/**
 * A size's classes are emitted UNPREFIXED so a call site can override them. While
 * they shipped as `data-[size=…]:` variants, that attribute selector outranked any
 * plain utility passed via className (0,2,0 vs 0,1,0), and twMerge kept both — a
 * modifier puts them in different groups — so the override was silently dead.
 * These assert the absence of the prefixed class, because that is the bug: the
 * override itself was always present in the class list, just never winning.
 */
describe("a call site's padding override", () => {
  it("is not outranked by the default size", () => {
    // The admin table's search box parks an icon in the left gutter and pushes the
    // text past it with pl-8; when this regressed, the placeholder ran under it.
    render(<Input aria-label="search" className="pl-8" />);
    const cls = screen.getByLabelText("search").className;
    expect(cls).toContain("pl-8");
    expect(cls).not.toContain("data-[size=default]:px-2.5");
  });

  it("is not outranked by the large size either", () => {
    // The upload forms nudge their file input's button down with pt-2.5.
    render(<Input size="lg" aria-label="large pad" className="pt-2.5" />);
    const cls = screen.getByLabelText("large pad").className;
    expect(cls).toContain("pt-2.5");
    expect(cls).not.toContain("data-[size=lg]:py-2");
  });

  it("still scales an un-overridden large input", () => {
    render(<Input size="lg" aria-label="large plain" />);
    const cls = screen.getByLabelText("large plain").className;
    expect(cls).toContain("h-11");
    expect(cls).toContain("px-3");
  });
});

describe("the cta Button size", () => {
  it("renders a full-width pill", () => {
    render(<Button size="cta">Work out my refund</Button>);
    const cls = screen.getByRole("button", {
      name: "Work out my refund",
    }).className;
    expect(cls).toContain("rounded-full");
    expect(cls).toContain("w-full");
    // The base cva's rounded-lg must have been merged away by twMerge, or the pill
    // silently loses to it depending on stylesheet order.
    expect(cls).not.toContain("rounded-lg");
  });

  it("spaces an icon from its label", () => {
    // The pending state puts a Spinner next to the label; the base cva sets no gap.
    render(<Button size="cta">Continue</Button>);
    expect(
      screen.getByRole("button", { name: "Continue" }).className,
    ).toContain("gap-2");
  });

  it("carries no layout margin — spacing belongs to the call site", () => {
    render(<Button size="cta">Continue</Button>);
    expect(
      screen.getByRole("button", { name: "Continue" }).className,
    ).not.toContain("mt-5");
  });

  it("keeps its horizontal padding when a call site forces auto width", () => {
    // Four call sites legitimately want an auto-width pill in a side-by-side row and
    // pass w-auto to get it (StatementUploadForm ×2, CisUploadForm's retry,
    // NextStepsPanel's "See my refund"). While the variant relied on w-full for its
    // horizontal room, cancelling that left a rounded-full control with vertical
    // padding and NONE horizontally, so the pill's curved ends cut into its own label.
    // It only showed from sm: up, because those rows stack to full width on mobile and
    // flex stretch hid it there.
    render(
      <Button size="cta" className="w-auto">
        Add another account
      </Button>,
    );
    const cls = screen.getByRole("button", {
      name: "Add another account",
    }).className;
    expect(cls).toContain("w-auto");
    expect(cls).not.toContain("w-full");
    expect(cls).toContain("px-7");
  });

  it("lets a block action hug its text when the layout needs it", () => {
    // The calculator's "know your numbers" disclosure is a subtle link that sits left
    // under a field rather than spanning the card.
    render(
      <Button variant="subtle-link" size="block" className="w-auto">
        Know your numbers?
      </Button>,
    );
    const cls = screen.getByRole("button", {
      name: "Know your numbers?",
    }).className;
    expect(cls).toContain("w-auto");
    // twMerge must have dropped the size's w-full, or the override is cosmetic only.
    expect(cls).not.toContain("w-full");
  });

  it("renders the subtle secondary action muted and dotted", () => {
    render(
      <Button variant="subtle-link" size="block">
        Edit my figures
      </Button>,
    );
    const cls = screen.getByRole("button", {
      name: "Edit my figures",
    }).className;
    expect(cls).toContain("text-muted-foreground");
    expect(cls).toContain("decoration-dotted");
    // Distinct from the upstream `link` variant, which is primary-coloured.
    expect(cls).not.toContain("text-primary");
  });
});
