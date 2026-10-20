"use client";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  AMENDMENT_GUIDANCE,
  AMENDMENT_GUIDANCE_URL,
} from "@/lib/return-revisions/filing-guidance";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
export function AmendReturnDialog({ ownership }: { ownership: CaseOwnership }) {
  const router = useRouter();
  const fieldId = useId();
  const [open, setOpen] = useState(false),
    [status, setStatus] = useState<string | null>(null),
    [ack, setAck] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [needsSupport, setNeedsSupport] = useState(false);
  async function start() {
    if (!status || (status === "filed" && !ack) || busy) return;
    setBusy(true);
    setError(null);
    setNeedsSupport(false);
    try {
      const res = await fetch("/api/return-revisions/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ownership,
          filingStatus: status,
          guidanceAcknowledged: status === "filed" && ack,
        }),
      });
      const result = await res.json();
      if (result.error === "purchase_unavailable") {
        setNeedsSupport(true);
        setError(
          "We need to verify your original purchase before enabling amendments. Your original return is still available.",
        );
        return;
      }
      if (!res.ok || !result.questionsHref) throw new Error("start");
      router.push(result.questionsHref);
    } catch {
      setError(
        "We couldn't open your amendment just now. Your original return is still available.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) {
          setStatus(null);
          setAck(false);
          setError(null);
          setNeedsSupport(false);
        }
      }}
    >
      <DialogTrigger render={<Button variant="outline" />}>
        Amend my answers
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogTitle>Have you already filed this return with HMRC?</DialogTitle>
        <DialogDescription>
          Revisions for this tax year are included in your purchase. Your
          original filing table stays available.
        </DialogDescription>
        <RadioGroup
          value={status}
          onValueChange={(value) => {
            setStatus(value as string);
            setAck(false);
          }}
        >
          <label htmlFor={`${fieldId}-no`} className="flex items-center gap-3">
            <RadioGroupItem id={`${fieldId}-no`} value="not_filed" />
            No
          </label>
          <label htmlFor={`${fieldId}-yes`} className="flex items-center gap-3">
            <RadioGroupItem id={`${fieldId}-yes`} value="filed" />
            Yes
          </label>
        </RadioGroup>
        {status === "filed" && (
          <div className="space-y-4 rounded-lg border border-border bg-muted/30 p-4">
            <p className="text-sm leading-relaxed">{AMENDMENT_GUIDANCE}</p>
            <a
              className="block text-sm underline"
              href={AMENDMENT_GUIDANCE_URL}
              target="_blank"
              rel="noreferrer"
            >
              Read HMRC amendment guidance
            </a>
            <label
              htmlFor={`${fieldId}-ack`}
              className="flex items-start gap-3 text-sm"
            >
              <Checkbox
                id={`${fieldId}-ack`}
                checked={ack}
                onCheckedChange={(value) => setAck(value === true)}
              />
              I understand I must amend the filed return with HMRC myself.
            </label>
          </div>
        )}
        {needsSupport && (
          <a href="mailto:hello@quibo.co.uk" className="text-sm underline">
            Contact Quibo support
          </a>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button
          disabled={busy || !status || (status === "filed" && !ack)}
          onClick={() => void start()}
        >
          {busy
            ? "Opening…"
            : status === "filed"
              ? "Continue with an amendment"
              : "Continue to revised return"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
