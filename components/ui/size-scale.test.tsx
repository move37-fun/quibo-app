// @vitest-environment jsdom

/**
 * ONE `lg`, ONE HEIGHT. Button, Input, SelectTrigger and DatePicker are all h-9 as of
 * 1 Sep 2026; before that `lg` meant 36px on a Button and 44px on an Input, so a field
 * and its own submit button disagreed and the name told you nothing about the size.
 *
 * The `cta` size is gone with them — a bespoke ~54px pill whose height came from
 * padding rather than a height. A full-width primary action is now
 * `size="lg" className="w-full"`, which is how shadcn's own docs write it.
 *
 * Most of these assert the `data-size` contract rather than Tailwind class strings:
 * the classes are keyed off the attribute, so the attribute is the API. The few that
 * do assert classes say why.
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
    // h-9, the same height Button's `lg` is. Asserted as a class because jsdom
    // computes no layout, so a measured height would be 0 for everything and would
    // pass on the bug.
    expect(cls).toContain("h-9");
    expect(cls).toContain("px-3");
  });

  it("gives Button and Input the SAME height at lg", () => {
    // The regression this whole change exists to prevent. Two components, one size
    // name: if these ever disagree again, a form and its submit button do too.
    render(
      <>
        <Input size="lg" aria-label="field" />
        <Button size="lg">Submit</Button>
      </>,
    );
    expect(screen.getByLabelText("field").className).toContain("h-9");
    expect(screen.getByRole("button", { name: "Submit" }).className).toContain(
      "h-9",
    );
  });
});

describe("the primary customer action", () => {
  it("is a stock lg button, not a bespoke size", () => {
    render(
      <Button size="lg" className="w-full">
        Work out my refund
      </Button>,
    );
    const cls = screen.getByRole("button", {
      name: "Work out my refund",
    }).className;
    // Stock height, stock radius. The old `cta` was h-auto + py-3.5 (~54px) and
    // rounded-full; both went on 1 Sep 2026.
    expect(cls).toContain("h-9");
    expect(cls).toContain("w-full");
    expect(cls).not.toContain("rounded-full");
    expect(cls).not.toContain("py-3.5");
  });

  it("takes its width from the call site, never from the size", () => {
    // `cta` was `w-full` by default and four call sites had to cancel it with
    // `w-auto`. Width is a layout decision, so it now belongs to the call site and
    // an unqualified lg button is auto-width.
    render(<Button size="lg">Add another account</Button>);
    const cls = screen.getByRole("button", {
      name: "Add another account",
    }).className;
    expect(cls).not.toContain("w-full");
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
