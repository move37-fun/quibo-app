"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const KINDS = [
  { value: "bank_parse", label: "Bank statement" },
  { value: "card_parse", label: "Credit card statement" },
  { value: "cis_parse", label: "CIS statement" },
];

export function ParseReviewLookup() {
  const router = useRouter();
  const [kind, setKind] = useState("bank_parse");
  const [id, setId] = useState("");
  const validId =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      id.trim(),
    );
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (validId)
          router.push(`/admin/ai-review?kind=${kind}&id=${id.trim()}`);
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="parse-kind">Document type</Label>
        <Select
          value={kind}
          onValueChange={(value) => setKind(String(value))}
          items={KINDS}
        >
          <SelectTrigger id="parse-kind" className="w-52">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {KINDS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="min-w-56 flex-1 space-y-2">
        <Label htmlFor="parse-id">Parse result ID</Label>
        <Input
          id="parse-id"
          value={id}
          onChange={(event) => setId(event.target.value)}
          placeholder="UUID from the parse result"
        />
      </div>
      <Button type="submit" disabled={!validId}>
        Open result
      </Button>
    </form>
  );
}
