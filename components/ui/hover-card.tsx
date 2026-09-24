"use client";

import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import {
  createContext,
  type ReactNode,
  useContext,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils";

type HoverState = {
  openByPress: () => void;
  setHovered: (hovered: boolean) => void;
};
const HoverStateContext = createContext<HoverState | null>(null);

type HoverCardProps = Omit<PopoverPrimitive.Root.Props, "children"> & {
  children: ReactNode;
};

function HoverCard({
  defaultOpen = false,
  open,
  onOpenChange,
  children,
  ...props
}: HoverCardProps) {
  const [pressedOpen, setPressedOpen] = useState(defaultOpen);
  const [hoverOpen, setHoverOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isControlled = open !== undefined;

  const setHovered = (hovered: boolean) => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    if (hovered) {
      setHoverOpen(true);
    } else {
      closeTimer.current = setTimeout(() => setHoverOpen(false), 250);
    }
  };

  return (
    <PopoverPrimitive.Root
      data-slot="hover-card"
      {...props}
      open={isControlled ? open : pressedOpen || hoverOpen}
      onOpenChange={(nextOpen, eventDetails) => {
        if (!isControlled) setPressedOpen(nextOpen);
        onOpenChange?.(nextOpen, eventDetails);
      }}
    >
      <HoverStateContext.Provider
        value={{
          openByPress: () => {
            if (!isControlled) setPressedOpen(true);
          },
          setHovered,
        }}
      >
        {children}
      </HoverStateContext.Provider>
    </PopoverPrimitive.Root>
  );
}

function HoverCardTrigger({
  onClick,
  onPointerEnter,
  onPointerLeave,
  ...props
}: PopoverPrimitive.Trigger.Props) {
  const hoverState = useContext(HoverStateContext);

  return (
    <PopoverPrimitive.Trigger
      data-slot="hover-card-trigger"
      {...props}
      onClick={(event) => {
        onClick?.(event);
        hoverState?.openByPress();
      }}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        if (event.pointerType !== "touch") hoverState?.setHovered(true);
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        if (event.pointerType !== "touch") hoverState?.setHovered(false);
      }}
    />
  );
}

function HoverCardContent({
  className,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  alignOffset = 4,
  onPointerEnter,
  onPointerLeave,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<
    PopoverPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
  >) {
  const hoverState = useContext(HoverStateContext);

  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-50"
      >
        <PopoverPrimitive.Popup
          data-slot="hover-card-content"
          className={cn(
            "z-50 w-64 origin-(--transform-origin) rounded-lg bg-popover p-2.5 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className,
          )}
          {...props}
          onPointerEnter={(event) => {
            onPointerEnter?.(event);
            if (event.pointerType !== "touch") hoverState?.setHovered(true);
          }}
          onPointerLeave={(event) => {
            onPointerLeave?.(event);
            if (event.pointerType !== "touch") hoverState?.setHovered(false);
          }}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

export { HoverCard, HoverCardContent, HoverCardTrigger };
