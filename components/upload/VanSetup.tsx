"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AnswerOwnership } from "@/lib/live-questions/answer-ownership";
import type { Vehicle } from "@/lib/live-questions/method-lock";
import { questionId } from "@/lib/live-questions/types";
import type { VanDetailsAnswer } from "@/lib/live-questions/van-setup";

function taxYearMonths(taxYear: string): readonly string[] {
  const firstYear = Number(taxYear.slice(0, 4));
  if (!Number.isInteger(firstYear)) return [];
  return Array.from({ length: 12 }, (_, index) => {
    const month = ((index + 3) % 12) + 1;
    const year = firstYear + (month <= 3 ? 1 : 0);
    return `${year}-${String(month).padStart(2, "0")}`;
  });
}

export function VanSetup({
  ownership,
  van,
  decided,
  privateUsePercent,
  details,
  taxYear,
}: {
  ownership: AnswerOwnership;
  van: Vehicle | null;
  decided: boolean;
  privateUsePercent: number | null;
  details: VanDetailsAnswer | null;
  taxYear: string | null;
}) {
  const [usesVan, setUsesVan] = useState<boolean | null>(
    decided ? van !== null : null,
  );
  const [nickname, setNickname] = useState(
    van?.label === "Your van" ? "" : (van?.label ?? ""),
  );
  const [use, setUse] = useState<"work_only" | "mixed" | null>(
    privateUsePercent === null
      ? null
      : privateUsePercent === 0
        ? "work_only"
        : "mixed",
  );
  const [workPercent, setWorkPercent] = useState(
    privateUsePercent === null ? "" : String(100 - privateUsePercent),
  );
  const [onFinance, setOnFinance] = useState<boolean | null>(
    details?.onFinance ?? null,
  );
  const [financeProvider, setFinanceProvider] = useState(
    details?.financeProvider ?? "",
  );
  const [boughtMonth, setBoughtMonth] = useState(details?.boughtMonth ?? "");
  const boughtMonthOptions = [
    { value: "before", label: "Before this tax year" },
    ...taxYearMonths(taxYear ?? "").map((month) => ({
      value: month,
      label: new Intl.DateTimeFormat("en-GB", {
        month: "long",
        year: "numeric",
      }).format(new Date(`${month}-15T00:00:00Z`)),
    })),
  ];
  const [purchasePrice, setPurchasePrice] = useState(
    details?.purchasePence ? (details.purchasePence / 100).toFixed(2) : "",
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(answer: object) {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/dashboard/answers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ownership, answer }),
      });
      if (!response.ok) throw new Error("save_failed");
      window.location.reload();
    } catch {
      setError("We couldn't save your van details. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const percentage = Number(workPercent);
  const validPercentage =
    workPercent.trim() !== "" &&
    Number.isInteger(percentage) &&
    percentage >= 1 &&
    percentage <= 99;
  const workUseChanged =
    van !== null &&
    decided &&
    use !== null &&
    (use === "work_only"
      ? privateUsePercent !== 0
      : validPercentage && privateUsePercent !== 100 - percentage);
  const validPrice =
    /^\d+(?:\.\d{1,2})?$/.test(purchasePrice) && Number(purchasePrice) > 0;
  const validDetails =
    onFinance === true
      ? financeProvider.trim().length > 0 && financeProvider.length <= 120
      : onFinance === false &&
        (boughtMonth === "before" ||
          (boughtMonthOptions.some((option) => option.value === boughtMonth) &&
            validPrice));
  const detailAnswer =
    van && validDetails
      ? {
          questionId: questionId("van_details", van.id),
          kind: "van_details" as const,
          vehicleId: van.id,
          onFinance: onFinance === true,
          financeProvider: onFinance ? financeProvider.trim() : null,
          boughtMonth: onFinance ? null : boughtMonth,
          purchasePence:
            onFinance || boughtMonth === "before"
              ? null
              : Math.round(Number(purchasePrice) * 100),
        }
      : null;
  const detailsChanged =
    detailAnswer !== null &&
    (details === null ||
      details.onFinance !== detailAnswer.onFinance ||
      details.financeProvider !== detailAnswer.financeProvider ||
      details.boughtMonth !== detailAnswer.boughtMonth ||
      details.purchasePence !== detailAnswer.purchasePence);

  return (
    <Card className="mb-10 border-primary/40 shadow-sm">
      <CardHeader>
        <p className="text-primary text-xs font-semibold uppercase tracking-widest">
          Before we review your statements
        </p>
        <CardTitle className="text-2xl">Tell us about your van</CardTitle>
        <CardDescription>
          We use your answer when you select individual van payments for work.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <div>
          <p className="mb-2 text-sm font-medium">Do you use a van for work?</p>
          <RadioGroup
            aria-label="Do you use a van for work?"
            value={usesVan === null ? null : usesVan ? "yes" : "no"}
            onValueChange={(value) => setUsesVan(value === "yes")}
            className="flex flex-wrap items-center gap-x-4 gap-y-2"
          >
            <div className="flex items-center gap-2">
              <RadioGroupItem id="van-setup-uses-yes" value="yes" />
              <Label htmlFor="van-setup-uses-yes">Yes</Label>
            </div>
            <div className="flex items-center gap-2">
              <RadioGroupItem id="van-setup-uses-no" value="no" />
              <Label htmlFor="van-setup-uses-no">No</Label>
            </div>
          </RadioGroup>
        </div>
        {usesVan ? (
          <>
            <div>
              <label
                htmlFor="van-setup-nickname"
                className="mb-2 block text-sm font-medium"
              >
                What do you call your van?{" "}
                <span className="text-muted-foreground font-normal">
                  Optional
                </span>
              </label>
              <Input
                id="van-setup-nickname"
                value={nickname}
                onChange={(event) => setNickname(event.target.value)}
                maxLength={60}
                placeholder="e.g. White Transit"
              />
            </div>
            {van && decided ? (
              <div>
                <p className="mb-2 text-sm font-medium">
                  How much do you use it for work?
                </p>
                <RadioGroup
                  aria-label="Van work use"
                  value={use}
                  onValueChange={(value) =>
                    setUse(value as "work_only" | "mixed")
                  }
                  className="flex flex-wrap items-center gap-x-4 gap-y-2"
                >
                  <div className="flex items-center gap-2">
                    <RadioGroupItem
                      id="van-setup-work-only"
                      value="work_only"
                    />
                    <Label htmlFor="van-setup-work-only">Work only</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <RadioGroupItem id="van-setup-mixed" value="mixed" />
                    <Label htmlFor="van-setup-mixed">Work and personal</Label>
                  </div>
                </RadioGroup>
                {use === "mixed" ? (
                  <div className="mt-3 flex items-center gap-2">
                    <Input
                      aria-label="Van work-use percentage"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={99}
                      value={workPercent}
                      onChange={(event) => setWorkPercent(event.target.value)}
                      className="w-24"
                    />
                    <span className="text-sm">% used for work</span>
                  </div>
                ) : null}
              </div>
            ) : null}
            {van && decided && privateUsePercent !== null ? (
              <div className="space-y-4 border-t pt-5">
                <p className="text-sm font-medium">Is the van on finance?</p>
                <RadioGroup
                  aria-label="Is the van on finance?"
                  value={onFinance === null ? null : onFinance ? "yes" : "no"}
                  onValueChange={(value) => setOnFinance(value === "yes")}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2"
                >
                  <div className="flex items-center gap-2">
                    <RadioGroupItem id="van-setup-finance-yes" value="yes" />
                    <Label htmlFor="van-setup-finance-yes">Yes</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <RadioGroupItem id="van-setup-finance-no" value="no" />
                    <Label htmlFor="van-setup-finance-no">No</Label>
                  </div>
                </RadioGroup>
                {onFinance === true ? (
                  <div>
                    <label
                      htmlFor="van-finance-provider"
                      className="mb-2 block text-sm font-medium"
                    >
                      Who is the finance with?
                    </label>
                    <Input
                      id="van-finance-provider"
                      value={financeProvider}
                      onChange={(event) =>
                        setFinanceProvider(event.target.value)
                      }
                      maxLength={120}
                      placeholder="e.g. Close Brothers Motor Finance"
                    />
                    <p className="text-muted-foreground mt-2 text-sm">
                      We keep the provider with your van details. Check the
                      Finance payments in your work costs before filing.
                    </p>
                  </div>
                ) : null}
                {onFinance === false ? (
                  <>
                    <div>
                      <label
                        htmlFor="van-bought-month"
                        className="mb-2 block text-sm font-medium"
                      >
                        When did you buy it?
                      </label>
                      <Select
                        value={boughtMonth || null}
                        items={boughtMonthOptions}
                        onValueChange={(value) => setBoughtMonth(value ?? "")}
                      >
                        <SelectTrigger id="van-bought-month" className="w-full">
                          <SelectValue placeholder="Choose a month" />
                        </SelectTrigger>
                        <SelectContent>
                          {boughtMonthOptions.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-muted-foreground mt-2 text-sm">
                        If you bought it before 6 April at the start of this tax
                        year, choose “Before this tax year”.
                      </p>
                    </div>
                    {boughtMonth && boughtMonth !== "before" ? (
                      <div>
                        <label
                          htmlFor="van-purchase-price"
                          className="mb-2 block text-sm font-medium"
                        >
                          How much did you pay for it?
                        </label>
                        <div className="flex items-center gap-2">
                          <span aria-hidden>£</span>
                          <Input
                            id="van-purchase-price"
                            type="text"
                            inputMode="decimal"
                            value={purchasePrice}
                            onChange={(event) =>
                              setPurchasePrice(event.target.value)
                            }
                            placeholder="0.00"
                            className="max-w-40"
                          />
                        </div>
                        <p className="text-muted-foreground mt-2 text-sm">
                          We count the work-use share of this purchase once. If
                          its bank payment appears under Van costs, leave that
                          payment unticked so it is not counted twice.
                        </p>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </CardContent>
      <CardFooter className="justify-end">
        {!decided ||
        (van?.label !== (nickname.trim() || "Your van") && usesVan) ||
        usesVan !== (van !== null) ? (
          <Button
            disabled={saving || usesVan === null}
            onClick={() =>
              void save({
                questionId: questionId("vehicle_roster"),
                kind: "vehicle_roster",
                vehicles: usesVan
                  ? [
                      {
                        id: van?.id ?? null,
                        label: nickname.trim() || "Your van",
                        kind: "van",
                      },
                    ]
                  : [],
              })
            }
          >
            Save van
          </Button>
        ) : van &&
          (privateUsePercent === null ||
            workUseChanged ||
            (use === "mixed" && !validPercentage)) ? (
          <Button
            disabled={
              saving || use === null || (use === "mixed" && !validPercentage)
            }
            onClick={() =>
              void save({
                questionId: questionId("vehicle_private_use", van.id),
                kind: "vehicle_private_use",
                vehicleId: van.id,
                privateUsePercent: use === "work_only" ? 0 : 100 - percentage,
              })
            }
          >
            Save work use
          </Button>
        ) : van && (details === null || detailsChanged) ? (
          <Button
            disabled={saving || detailAnswer === null}
            onClick={() => detailAnswer && void save(detailAnswer)}
          >
            Save van purchase details
          </Button>
        ) : (
          <p className="text-muted-foreground text-sm">
            Van details saved. You can continue with your statements.
          </p>
        )}
      </CardFooter>
    </Card>
  );
}
