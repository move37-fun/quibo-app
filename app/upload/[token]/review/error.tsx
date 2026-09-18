"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function ReviewError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();

  useEffect(() => {
    console.error("review route error", error);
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
              <CardTitle>This page couldn’t load</CardTitle>
              <p className="text-muted-foreground text-sm">
                Your statements are safe. Try loading the review again.
              </p>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {error.digest ? (
            <p className="text-muted-foreground text-sm">
              Quote this reference if you contact us:{" "}
              <code className="bg-muted text-foreground rounded px-1.5 py-0.5 font-mono text-xs">
                {error.digest}
              </code>
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={retry}>
              <RotateCcw />
              Try again
            </Button>
            <Button variant="outline" render={<Link href="/contact" />}>
              Contact us
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
