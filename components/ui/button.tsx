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
        // The customer-flow primary action: a brand pill, full-width by default.
        // Promoted from a duplicated className string copy-pasted into four files, which
        // overrode the whole size system including the radius. Deliberately carries no
        // margin — spacing is the call site's job. `gap-2` is for the pending-state
        // spinner: the base cva sets no gap, and only the `default`/`sm` sizes ship one.
        //
        // ⚠️ `px-7` IS LOAD-BEARING, even though it looks redundant next to `w-full`.
        // Four call sites legitimately want an auto-width pill in a side-by-side row and
        // pass `className="w-auto"` to get it — StatementUploadForm ×2, CisUploadForm's
        // retry, and NextStepsPanel's "See my refund". Cancelling `w-full` used to leave
        // a `rounded-full` control with vertical padding and NO horizontal padding, so
        // the pill's curved ends cut into its own label. It only showed from `sm:` up,
        // because those rows stack to full width on mobile and stretch hides it.
        // With `w-full` the padding is invisible (the label is centred either way), so
        // this costs the default case nothing. Do not "tidy" it away.
        cta: "h-auto w-full gap-2 rounded-full px-7 py-3.5 text-base font-bold",
        // Dimensions for a full-width TEXT action stacked under a CTA — it pairs with
        // `variant="subtle-link"`, which is the only variant that paints nothing.
        //
        // ⚠️ `p-0` IS THE POINT, AND IT IS ONLY SAFE WITHOUT A BACKGROUND. On a filled or
        // outlined variant it paints a box around zero padding, so the control's height
        // collapses to the text's line box (~20px) — well under a 44px touch target, and
        // it reads as a squashed button rather than the link this size is for. Four call
        // sites had drifted into exactly that (FilingRouteChoice ×2, AuthorisationFlow ×2)
        // and were moved to `cta` on 2026-08-21. A full-width action that PAINTS wants
        // `cta`; do not add padding here to accommodate one, or you inflate every one of
        // the subtle-link call sites this size actually exists for.
        block: "h-auto w-full p-0 text-sm font-semibold",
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
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  // Base UI's Button assumes a native <button> (nativeButton defaults true). When
  // it's rendered as something else via `render` — e.g. a Next.js <Link> (→ <a>)
  // for a link-styled button — that assumption is wrong and Base UI warns. Infer
  // the flag from the render element's tag (only a real <button> is native),
  // while still honouring an explicit `nativeButton` from the caller.
  const resolvedNativeButton =
    nativeButton ?? (!isValidElement(render) || render.type === "button");
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      nativeButton={resolvedNativeButton}
      render={render}
      {...props}
    />
  );
}

export { Button, buttonVariants };
