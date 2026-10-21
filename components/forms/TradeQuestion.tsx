"use client";

import { useFormContext, useWatch } from "react-hook-form";
import { TextField } from "@/components/forms/TextField";
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CAPTURE_TRADE_OPTIONS } from "@/config/capture-trades";

/** Shared field names pair with captureTradeSchema or optionalTradeSchema. */
type TradeValues = { tradeSelection: string; selfDescribedTrade?: string };

/** One trade question, including the conditional Other answer, in any RHF form. */
export function TradeQuestion({ optional = false }: { optional?: boolean }) {
  const {
    control,
    formState: { isSubmitting },
  } = useFormContext<TradeValues>();
  const selectedTrade = useWatch({ control, name: "tradeSelection" });

  return (
    <>
      <FormField
        control={control}
        name="tradeSelection"
        render={({ field }) => (
          <FormItem>
            <FormLabel>
              What's your trade?
              {optional && (
                <span className="text-muted-foreground font-normal">
                  (optional)
                </span>
              )}
            </FormLabel>
            <Select
              name={field.name}
              value={field.value}
              items={CAPTURE_TRADE_OPTIONS}
              onValueChange={field.onChange}
              disabled={isSubmitting}
            >
              <FormControl>
                <SelectTrigger
                  className="w-full"
                  aria-required={!optional}
                  onBlur={field.onBlur}
                  ref={field.ref}
                >
                  <SelectValue placeholder="Select your trade" />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {CAPTURE_TRADE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />
      {selectedTrade === "other" && (
        <TextField
          control={control}
          name="selfDescribedTrade"
          label="Tell us your trade"
          placeholder="e.g. stone mason"
          autoComplete="off"
          maxLength={80}
          required
        />
      )}
    </>
  );
}
