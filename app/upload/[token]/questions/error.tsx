"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { startTransition, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** Recoverable boundary for transient token/questions reads. */
export default function QuestionsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();

  useEffect(() => {
    console.error("questions route error", error);
  }, [error]);

  function retry() {
    startTransition(() => {
      router.refresh();
      reset();
    });
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-5 py-12">
      <Card className="w-full max-w-xl">
        <CardHeader>
          <div className="flex items-start gap-3">
            <span className="text-destructive bg-destructive/10 mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg">
              <TriangleAlert className="size-5" />
            </span>
            <div className="space-y-1">
              <CardTitle>We couldn&apos;t load your questions</CardTitle>
              <p className="text-muted-foreground text-sm">
                Your answers are safe. Try loading the questions again.
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Button onClick={retry}>
            <RotateCcw />
            Try again
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
