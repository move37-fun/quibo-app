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

describe("the stock size axes", () => {
  it("gives Input NO size attribute, because it has no size axis", () => {
    // Upstream has none, and the local one added on 10 Aug 2026 was removed on
    // 1 Sep 2026. Asserted rather than deleted: re-adding a size prop here is the
    // exact change that made `lg` mean two different heights.
    render(<Input aria-label="plain" />);
    expect(screen.getByLabelText("plain").getAttribute("data-size")).toBeNull();
  });

  it("gives Textarea no size attribute either", () => {
    render(<Textarea aria-label="area" />);
    expect(screen.getByLabelText("area").getAttribute("data-size")).toBeNull();
  });

  it("keeps SelectTrigger's stock sm | default axis", () => {
    // Select DOES have a size axis upstream — `sm` and `default`. Only the local
    // `lg` was removed, so this asserts the stock one still works.
    render(
      <Select>
        <SelectTrigger size="sm" aria-label="small select">
          <SelectValue placeholder="Pick one" />
        </SelectTrigger>
      </Select>,
    );
    expect(
      screen.getByLabelText("small select").getAttribute("data-size"),
    ).toBe("sm");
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
    render(<Input aria-label="large pad" className="pt-2.5" />);
    const cls = screen.getByLabelText("large pad").className;
    expect(cls).toContain("pt-2.5");
    expect(cls).not.toContain("data-[size=lg]:py-2");
  });

  it("uses the stock height and padding", () => {
    render(<Input aria-label="plain" />);
    const cls = screen.getByLabelText("plain").className;
    // Asserted as a class because jsdom computes no layout — every offsetHeight is
    // 0, so a measured assertion would pass on the bug.
    expect(cls).toContain("h-8");
    expect(cls).toContain("px-2.5");
  });

  it("keeps 16px text on mobile, so iOS does not zoom on focus", () => {
    // Stock, and worth pinning: a focused input under 16px makes Safari zoom the
    // viewport, which jumps every form on a phone. `md:text-sm` shrinks it only
    // where there is no touch keyboard.
    render(<Input aria-label="ios" />);
    const cls = screen.getByLabelText("ios").className;
    expect(cls).toContain("text-base");
    expect(cls).toContain("md:text-sm");
  });

  it("gives Button and Input THE SAME height with neither qualified", () => {
    // The whole point of going back to stock. shadcn aligns form controls at the
    // DEFAULT size — Input is h-8 and Button's default is h-8 — so an unqualified
    // pair lines up by construction. The repo's old custom `lg` axis is what made
    // this false: it meant 36px on a Button and 44px on an Input.
    render(
      <>
        <Input aria-label="field" />
        <Button>Submit</Button>
      </>,
    );
    expect(screen.getByLabelText("field").className).toContain("h-8");
    expect(screen.getByRole("button", { name: "Submit" }).className).toContain(
      "h-8",
    );
  });
});

describe("the primary customer action", () => {
  it("is a stock default button, not a bespoke size", () => {
    render(<Button className="w-full">Work out my refund</Button>);
    const cls = screen.getByRole("button", {
      name: "Work out my refund",
    }).className;
    // The old `cta` was `h-auto ... py-3.5 rounded-full text-base font-bold` — about
    // 54px, with its height coming from PADDING rather than a height. All of it went
    // on 1 Sep 2026 in favour of shadcn's own values.
    expect(cls).toContain("h-8");
    expect(cls).not.toContain("rounded-full");
    expect(cls).not.toContain("py-3.5");
  });

  it("takes its width from the call site, never from the size", () => {
    // `cta` was `w-full` by default and four call sites had to cancel it with
    // `w-auto`. No stock shadcn size carries width, so it belongs to the call site.
    render(<Button>Add another account</Button>);
    expect(
      screen.getByRole("button", { name: "Add another account" }).className,
    ).not.toContain("w-full");
  });
});

/**
 * `subtle-link` is a custom VARIANT and stays; `block` was a custom SIZE and went.
 *
 * That is the distinction shadcn draws, and the reason these two were treated
 * differently in the same pass: editing this cva to add a variant is the documented
 * extension point, whereas `block` carried `w-full` and `p-0` — no stock size
 * includes width, and that one set no height at all.
 */
describe("the subtle secondary action", () => {
  it("renders muted and dotted, distinct from the stock link variant", () => {
    render(<Button variant="subtle-link">Edit my figures</Button>);
    const cls = screen.getByRole("button", {
      name: "Edit my figures",
    }).className;
    expect(cls).toContain("text-muted-foreground");
    expect(cls).toContain("decoration-dotted");
    // Upstream `link` is primary-coloured; this deliberately is not.
    expect(cls).not.toContain("text-primary");
  });

  it("spans only when the call site says so", () => {
    // It used to span by default, because `block` carried `w-full` — so the
    // calculator's left-aligned "know your numbers" disclosure had to cancel it
    // with `w-auto`. Now the default is auto and spanning is opt-in, which is the
    // way round shadcn does it.
    render(<Button variant="subtle-link">Know your numbers?</Button>);
    expect(
      screen.getByRole("button", { name: "Know your numbers?" }).className,
    ).not.toContain("w-full");

    render(
      <Button variant="subtle-link" className="w-full">
        Send my statements
      </Button>,
    );
    expect(
      screen.getByRole("button", { name: "Send my statements" }).className,
    ).toContain("w-full");
  });
});
