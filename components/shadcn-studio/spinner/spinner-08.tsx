import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";

/** Keep the page visible without a scroll container that blocks its sticky sidebar. */
const SpinnerBlurDemo = ({
  children,
  loading,
  text = "Checking your documents…",
}: {
  children: ReactNode;
  loading: boolean;
  text?: string;
}) => (
  <Card className="relative w-full overflow-visible border-0 bg-transparent py-0 shadow-none ring-0">
    <div inert={loading}>{children}</div>
    {loading && (
      <Card
        className="bg-background/80 fixed inset-0 z-50 flex items-center justify-center rounded-none border-0 backdrop-blur-xs"
        role="status"
      >
        <CardContent className="flex grow flex-col items-center justify-center gap-2">
          <Spinner
            aria-hidden="true"
            role="presentation"
            className="size-5 opacity-60"
          />
          <p className="text-muted-foreground text-sm font-medium">{text}</p>
        </CardContent>
      </Card>
    )}
  </Card>
);

export default SpinnerBlurDemo;
