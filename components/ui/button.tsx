import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { isValidElement } from "react";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/80",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
        // The muted, dotted-underline secondary action ("edit", "back"). Distinct from
        // `link`, which is primary-coloured, solid and underlined only on hover.
        // `hover:text-foreground` is a DELIBERATE addition, not carried over: the old
        // linkClass had no hover rule, so these links did not respond to the cursor at
        // all. Approved by Gabriel on 2026-08-10 as the one intended appearance change in
        // an otherwise byte-for-byte refactor.
        "subtle-link":
          "text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground",
      },
      size: {
        default:
          "h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "size-8",
        "icon-xs":
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg",
        "icon-lg": "size-9",
        // ⛔ THE `cta` SIZE IS GONE (1 Sep 2026). Do not reintroduce it, and do not
        // re-add its class string at a call site — that duplication is what it was
        // created to end, and putting it back one file at a time is how it returns.
        //
        // It was `h-auto w-full gap-2 rounded-full px-7 py-3.5 text-base font-bold`:
        // a brand pill whose height came from PADDING rather than a height, which made
        // it ~54px against the stock scale's 36px `lg`. Gabriel's call was to conform
        // to shadcn's own size variants rather than carry a bespoke one, accepting the
        // loss of the pill (`rounded-full`) and its heavier type as a deliberate brand
        // change across the whole customer journey.
        //
        // A full-width primary action is now `size="lg" className="w-full"` — width is
        // a layout decision belonging to the call site, which is how shadcn's own docs
        // write it. `lg` is `h-9`, and Input/SelectTrigger/DatePicker were brought to
        // the SAME `h-9` in the same change, so a field and its submit button finally
        // agree. That agreement is the point: before it, `lg` meant 36px on a Button
        // and 44px on an Input.
        //
        // ⛔ THE `block` SIZE IS GONE TOO (1 Sep 2026). It was
        // `h-auto w-full p-0 text-sm font-semibold` — dimensions for a full-width
        // TEXT action stacked under a primary one, and every one of its 18 call
        // sites paired it with `variant="subtle-link"`.
        //
        // WHY IT WENT AND `subtle-link` DID NOT, which is the distinction worth
        // keeping: a custom VARIANT is shadcn's sanctioned extension point — their
        // own docs show editing this cva to add one — whereas `block` was a custom
        // SIZE carrying `w-full` and `p-0`. No stock size includes width, and this
        // one set no height at all; it was a link-shaped variant wearing a size's
        // clothes. So the appearance stayed as a variant and the dimensions went.
        //
        // A link-shaped action is now `variant="subtle-link"` at the DEFAULT size,
        // with `className="w-full"` where it should span. The variant paints
        // nothing, so the default size's padding is invisible on it — which is why
        // `p-0` was never load-bearing for appearance, only for height.
        //
        // ⚠️ A full-width action that PAINTS must not use `subtle-link`: on a filled
        // or outlined variant a link-shaped control reads as a squashed button.
        // Four call sites had drifted into exactly that (FilingRouteChoice ×2,
        // AuthorisationFlow ×2). Those want a normal variant at the default size.
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  render,
  nativeButton,
  role,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  // Base UI's Button assumes a native <button> (nativeButton defaults true). When
  // it's rendered as something else via `render` — e.g. a Next.js <Link> (→ <a>)
  // for a link-styled button — that assumption is wrong and Base UI warns. Infer
  // the flag from the render element's tag (only a real <button> is native),
  // while still honouring an explicit `nativeButton` from the caller.
  const resolvedNativeButton =
    nativeButton ?? (!isValidElement(render) || render.type === "button");

  // A LINK STYLED AS A BUTTON IS STILL A LINK, AND MUST SAY SO.
  //
  // Having decided the element is not a native button, Base UI stamps `role="button"`
  // and `tabIndex={0}` on it so that a <div> or <span> still announces and focuses as a
  // control. That is exactly right for those, and wrong for an <a href>: it is already
  // focusable, and it already has an interactive role — one that tells the user the
  // thing NAVIGATES rather than acts. Before this, 18 call sites (DoneStep, Navbar,
  // CaseOverview, the admin shell, the estimate page's one CTA…) shipped links that a
  // screen reader called buttons, and the only visible symptom was `getByRole("link")`
  // failing in a test.
  //
  // `href` IS THE SIGNAL, NOT THE TAG NAME. An element carrying one either is an anchor
  // or renders one — next/link always does, and its own type tells us nothing, so no
  // tag check could cover the commonest case here. An element without one has no link
  // semantics to preserve, so Base UI's role stands and the <span> keeps working.
  //
  // Read off `render.props`, never the outer props: `Button` accepts no `href` of its
  // own (it is a type error), so the render element is the only place one can be.
  const renderedHref =
    isValidElement<{ href?: unknown }>(render) && render.props.href;
  // An explicit `role` from the caller still wins — a link inside a menu is a
  // `menuitem` first.
  const resolvedRole = role ?? (renderedHref ? "link" : undefined);

  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      nativeButton={resolvedNativeButton}
      render={render}
      {...props}
      // SPREAD CONDITIONALLY, not as `role={resolvedRole}`. An explicit `role={undefined}`
      // is still an own property, and it would override Base UI's internal `role="button"`
      // with nothing — turning every <span>-rendered control into unlabelled text. Absent
      // means "leave Base UI's default alone"; present means "we know better".
      {...(resolvedRole ? { role: resolvedRole } : {})}
    />
  );
}

export { Button, buttonVariants };
