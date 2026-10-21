"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  type FormIssue,
  FormValidationField,
  useFormValidation,
} from "@/components/dashboard/QuestionsFormNavigation";
import {
  RevisionFields,
  useRevisionFetch,
} from "@/components/return-revisions/RevisionContext";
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

function VanSetupBody({
  ownership,
  van,
  decided,
  privateUsePercent,
  details,
  taxYear,
  embedded = false,
  onUsesVanChange,
  onValidationReveal,
}: {
  ownership: AnswerOwnership;
  van: Vehicle | null;
  decided: boolean;
  privateUsePercent: number | null;
  details: VanDetailsAnswer | null;
  taxYear: string | null;
  embedded?: boolean;
  onUsesVanChange?: (usesVan: boolean) => void;
  onValidationReveal?: () => void;
}) {
  const revisionFetch = useRevisionFetch();
  const router = useRouter();
  const [usesVan, setUsesVan] = useState<boolean | null>(
    decided ? van !== null : null,
  );
  const [vehicleId, setVehicleId] = useState<string | null>(van?.id ?? null);
  const [workPercent, setWorkPercent] = useState(
    privateUsePercent === null ? "100" : String(100 - privateUsePercent),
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

  const [saveRevision, setSaveRevision] = useState(0);
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);
  const savedVan = useRef(van);
  const savedUsesVan = useRef<boolean | null>(decided ? van !== null : null);
  const savedShare = useRef(privateUsePercent);
  const savedDetails = useRef(details);

  async function post(answer: object): Promise<{ vehicleId?: string }> {
    const response = await revisionFetch("/api/dashboard/answers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ownership, answer }),
    });
    if (!response.ok) throw new Error("save_failed");
    return response.json();
  }

  // Selection changes save immediately; text and number inputs save on blur.
  // Serialize snapshots so a slower old write can never replace the latest edit.
  const enqueueSave = useEffectEvent(() => {
    if (usesVan === null) return;
    if (usesVan && !validPercentage) {
      setError(
        "Enter a whole work-use percentage between 1 and 100, or choose No.",
      );
      return;
    }
    const snapshot = { usesVan, percentage, detailAnswer };
    pending.current += 1;
    setSaving(true);
    queue.current = queue.current.then(async () => {
      setError(null);
      try {
        if (savedUsesVan.current !== snapshot.usesVan) {
          const result = await post({
            questionId: questionId("vehicle_roster"),
            kind: "vehicle_roster",
            vehicles: snapshot.usesVan
              ? [
                  {
                    id: savedVan.current?.id ?? null,
                    label: savedVan.current?.label ?? "Your van",
                    kind: "van",
                  },
                ]
              : [],
          });
          if (snapshot.usesVan && !result.vehicleId)
            throw new Error("missing_vehicle_id");
          savedVan.current = snapshot.usesVan
            ? { id: result.vehicleId as string, label: "Your van", kind: "van" }
            : null;
          setVehicleId(savedVan.current?.id ?? null);
          savedUsesVan.current = snapshot.usesVan;
          savedShare.current = null;
          savedDetails.current = null;
        }
        const vehicle = savedVan.current;
        if (snapshot.usesVan && vehicle) {
          const privatePercent = 100 - snapshot.percentage;
          if (savedShare.current !== privatePercent) {
            await post({
              questionId: questionId("vehicle_private_use", vehicle.id),
              kind: "vehicle_private_use",
              vehicleId: vehicle.id,
              privateUsePercent: privatePercent,
            });
            savedShare.current = privatePercent;
          }
          if (
            snapshot.detailAnswer &&
            JSON.stringify(savedDetails.current) !==
              JSON.stringify(snapshot.detailAnswer)
          ) {
            const answer = {
              ...snapshot.detailAnswer,
              questionId: questionId("van_details", vehicle.id),
              vehicleId: vehicle.id,
            };
            await post(answer);
            savedDetails.current = answer;
          }
        }
        router.refresh();
      } catch {
        setError(
          "We couldn't save your van details. Please retry before continuing to Form.",
        );
      } finally {
        pending.current -= 1;
        if (pending.current === 0) setSaving(false);
      }
    });
  });
  useEffect(() => {
    if (saveRevision > 0) enqueueSave();
  }, [saveRevision]);
  const requestSave = () => setSaveRevision((revision) => revision + 1);

  const percentage = Number(workPercent);
  const validPercentage =
    workPercent.trim() !== "" &&
    Number.isInteger(percentage) &&
    percentage >= 1 &&
    percentage <= 100;
  const workUseChanged =
    van !== null &&
    decided &&
    validPercentage &&
    privateUsePercent !== 100 - percentage;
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
    vehicleId && validDetails
      ? {
          questionId: questionId("van_details", vehicleId),
          kind: "van_details" as const,
          vehicleId,
          onFinance: onFinance === true,
          financeProvider: onFinance ? financeProvider.trim() : null,
          boughtMonth: onFinance ? null : boughtMonth,
          purchasePence:
            onFinance || boughtMonth === "before"
              ? null
              : Math.round(Number(purchasePrice) * 100),
        }
      : null;
  // A finance answer may be entered while the roster save is still assigning the van ID.
  const savePendingDetails = useEffectEvent(() => {
    if (validDetails) setSaveRevision((revision) => revision + 1);
  });
  useEffect(() => {
    if (vehicleId && vehicleId !== van?.id) savePendingDetails();
  }, [vehicleId, van?.id]);
  const detailsChanged =
    detailAnswer !== null &&
    (details === null ||
      details.onFinance !== detailAnswer.onFinance ||
      details.financeProvider !== detailAnswer.financeProvider ||
      details.boughtMonth !== detailAnswer.boughtMonth ||
      details.purchasePence !== detailAnswer.purchasePence);
  const showRosterAction =
    usesVan !== null && (!decided || usesVan !== (van !== null));
  const showFooter = usesVan !== null && (usesVan || showRosterAction);

  useFormValidation(() => {
    const issues: FormIssue[] = [];
    const add = (target: string, message: string) =>
      issues.push({ target, message, reveal: onValidationReveal });
    if (usesVan === null)
      add(
        "validation-van-roster",
        "Choose Yes or No: do you use a van for work?",
      );
    if (usesVan) {
      if (!validPercentage)
        add(
          "validation-van-share",
          "Enter a whole work-use percentage between 1 and 100, or choose No.",
        );
      if (onFinance === null)
        add("validation-van-finance", "Choose whether your van is on finance.");
      if (
        onFinance === true &&
        (!financeProvider.trim() || financeProvider.length > 120)
      )
        add(
          "validation-van-provider",
          "Enter the name of your van finance provider (up to 120 characters).",
        );
      if (
        onFinance === false &&
        !boughtMonthOptions.some((option) => option.value === boughtMonth)
      )
        add("validation-van-month", "Choose when you bought your van.");
      if (
        onFinance === false &&
        boughtMonth &&
        boughtMonth !== "before" &&
        !validPrice
      )
        add(
          "validation-van-price",
          "Enter a van purchase price greater than £0, with no more than two decimal places.",
        );
    }
    if (pending.current > 0)
      add(
        "validation-van-roster",
        "Your van details are still saving. Wait before continuing to Form.",
      );
    else if (error) add("validation-van-roster", error);
    else if (showRosterAction || workUseChanged || detailsChanged)
      add(
        "validation-van-roster",
        "Finish editing your van details so they can save before continuing to Form.",
      );
    return issues;
  });

  return (
    <Card
      className={
        embedded
          ? "overflow-visible rounded-none border-0 bg-transparent py-0 shadow-none ring-0 [--card-spacing:0]"
          : "mb-10 border-primary/40 shadow-sm"
      }
    >
      {!embedded ? (
        <CardHeader>
          <p className="text-primary text-xs font-semibold uppercase tracking-widest">
            Your work costs
          </p>
          <CardTitle className="text-2xl">Tell us about your van</CardTitle>
          <CardDescription>
            We use your answer when you select individual van payments for work.
          </CardDescription>
        </CardHeader>
      ) : null}
      <CardContent className={embedded ? "space-y-6 px-0" : "space-y-6"}>
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <div>
          <FormValidationField id="validation-van-roster">
            <p className="mb-2 text-sm font-medium">
              Do you use a van for work?
            </p>
            <RadioGroup
              aria-label="Do you use a van for work?"
              value={usesVan === null ? null : usesVan ? "yes" : "no"}
              onValueChange={(value) => {
                const next = value === "yes";
                if (next && workPercent === "0") setWorkPercent("100");
                setUsesVan(next);
                requestSave();
                onUsesVanChange?.(next);
              }}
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
          </FormValidationField>
        </div>
        {usesVan ? (
          <>
            {usesVan ? (
              <div>
                <FormValidationField id="validation-van-share">
                  <label
                    htmlFor="van-work-percent"
                    className="mb-2 block text-sm font-medium"
                  >
                    What percentage do you use your van for work?
                  </label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="van-work-percent"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={100}
                      value={workPercent}
                      onBlur={requestSave}
                      aria-invalid={Boolean(error) && !validPercentage}
                      onChange={(event) => {
                        setWorkPercent(event.target.value);
                        if (event.target.value === "0") {
                          setUsesVan(false);
                          onUsesVanChange?.(false);
                          requestSave();
                        }
                      }}
                      className="w-24"
                    />
                    <span className="text-sm">% used for work</span>
                  </div>
                </FormValidationField>
              </div>
            ) : null}
            {usesVan ? (
              <div className="flex flex-col gap-6">
                {/* Keep the label and radios together: the validation wrapper uses contents. */}
                <div>
                  <FormValidationField id="validation-van-finance">
                    <p className="mb-2 text-sm font-medium">
                      Is the van on finance?
                    </p>
                    <RadioGroup
                      aria-label="Is the van on finance?"
                      value={
                        onFinance === null ? null : onFinance ? "yes" : "no"
                      }
                      onValueChange={(value) => {
                        setOnFinance(value === "yes");
                        requestSave();
                      }}
                      className="flex flex-wrap items-center gap-x-4 gap-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <RadioGroupItem
                          id="van-setup-finance-yes"
                          value="yes"
                        />
                        <Label htmlFor="van-setup-finance-yes">Yes</Label>
                      </div>
                      <div className="flex items-center gap-2">
                        <RadioGroupItem id="van-setup-finance-no" value="no" />
                        <Label htmlFor="van-setup-finance-no">No</Label>
                      </div>
                    </RadioGroup>
                  </FormValidationField>
                </div>
                {onFinance === true ? (
                  <div>
                    <FormValidationField id="validation-van-provider">
                      <label
                        htmlFor="van-finance-provider"
                        className="mb-2 block text-sm font-medium"
                      >
                        Who is the finance with?
                      </label>
                      <Input
                        id="van-finance-provider"
                        value={financeProvider}
                        onBlur={requestSave}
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
                    </FormValidationField>
                  </div>
                ) : null}
                {onFinance === false ? (
                  <>
                    <div>
                      <FormValidationField id="validation-van-month">
                        <label
                          htmlFor="van-bought-month"
                          className="mb-2 block text-sm font-medium"
                        >
                          When did you buy it?
                        </label>
                        <Select
                          value={boughtMonth || null}
                          items={boughtMonthOptions}
                          onValueChange={(value) => {
                            setBoughtMonth(value ?? "");
                            requestSave();
                          }}
                        >
                          <SelectTrigger
                            id="van-bought-month"
                            className="w-full"
                          >
                            <SelectValue placeholder="Choose a month" />
                          </SelectTrigger>
                          <SelectContent>
                            {boughtMonthOptions.map((option) => (
                              <SelectItem
                                key={option.value}
                                value={option.value}
                              >
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <p className="text-muted-foreground mt-2 text-sm">
                          If you bought it before 6 April at the start of this
                          tax year, choose “Before this tax year”.
                        </p>
                      </FormValidationField>
                    </div>
                    {boughtMonth && boughtMonth !== "before" ? (
                      <div>
                        <FormValidationField id="validation-van-price">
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
                              onBlur={requestSave}
                              onChange={(event) =>
                                setPurchasePrice(event.target.value)
                              }
                              placeholder="0.00"
                              className="max-w-40"
                            />
                          </div>
                          <p className="text-muted-foreground mt-2 text-sm">
                            We count the work-use share of this purchase once.
                            If its bank payment appears under Van costs, leave
                            that payment unticked so it is not counted twice.
                          </p>
                        </FormValidationField>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </CardContent>
      {showFooter ? (
        <CardFooter
          className={
            embedded
              ? "justify-start rounded-none border-0 bg-transparent px-0 pt-4 pb-0"
              : "justify-end"
          }
        >
          <div className="space-y-2">
            <p role="status" className="text-muted-foreground text-sm">
              {saving
                ? "Saving your van details…"
                : showRosterAction ||
                    workUseChanged ||
                    detailsChanged ||
                    error ||
                    (usesVan === true && !validDetails)
                  ? "Your van answers save automatically."
                  : "Van details saved. Complete any remaining questions before continuing to Form."}
            </p>
            {error ? (
              <Button type="button" variant="outline" onClick={requestSave}>
                Retry van details
              </Button>
            ) : null}
          </div>
        </CardFooter>
      ) : null}
    </Card>
  );
}

export function VanSetup(props: Parameters<typeof VanSetupBody>[0]) {
  return (
    <RevisionFields>
      <VanSetupBody {...props} />
    </RevisionFields>
  );
}
