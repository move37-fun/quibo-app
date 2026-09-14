"use client";

/**
 * One account on the statement upload form: its name, its period, and its two drop
 * zones (Rich, 2026-09-11: an add button on the form rather than a page after it).
 *
 * Presentational. It owns NO state: the whole draft comes in as a prop and every edit
 * goes back out through `onChange`. That is deliberate and is the reason this is a
 * component rather than a hook-per-account. A hook cannot be called once per element of
 * an array, so an account owning its own `useSelectedFiles` would have had to mirror
 * that state back up to the parent for submission, leaving two copies of one truth that
 * drift the moment an account is removed from the middle of the list.
 *
 * ⚠️ A SENT ACCOUNT RENDERS AS A RECEIPT, NOT AS FIELDS. Its batch is already stored and
 * already in the parse pipeline, so there is nothing an edit here could change; showing
 * editable fields would invite a subbie to "fix" an account that is beyond fixing, and
 * re-sending it would create a duplicate batch and a second paid parse run.
 */

import { Check, X } from "lucide-react";
import { BankStatementZone } from "@/components/bank-statements/BankStatementZone";
import { CardStatementZone } from "@/components/bank-statements/CardStatementZone";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { FieldError } from "@/components/ui/field";
import { FormControl, FormItem, FormLabel } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  MAX_BANK_STATEMENT_FILES,
  MAX_CARD_STATEMENT_FILES,
} from "@/config/uploads";
import {
  EMPTY_SELECTION,
  type FileSelection,
  zoneFor,
} from "@/lib/uploads/selection";

/**
 * One account's worth of the form, as held in the parent's array.
 *
 * `status` is what makes a partial send recoverable: a "sent" account is skipped on the
 * next press of Send, so pressing it again after one account failed retries exactly the
 * ones that did not land. Without it, a retry would re-post every account and create
 * duplicate batches.
 */
export interface AccountDraft {
  readonly id: string;
  readonly label: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly bank: FileSelection;
  readonly card: FileSelection;
  readonly status: "pending" | "sent";
  /** Why this account's own request failed, shown against it. Null when it has not. */
  readonly failure: string | null;
  /** "Attach something" and friends: the account, not one of its zones, is at fault. */
  readonly problem: string | null;
}

/** A fresh, empty account. */
export function emptyAccount(id: string): AccountDraft {
  return {
    id,
    label: "",
    periodStart: "",
    periodEnd: "",
    bank: EMPTY_SELECTION,
    card: EMPTY_SELECTION,
    status: "pending",
    failure: null,
    problem: null,
  };
}

export function AccountBlock({
  account,
  position,
  total,
  showCardZone,
  onChange,
  onRemove,
}: {
  account: AccountDraft;
  /** 1-based, for the legend and the remove button's name. */
  position: number;
  total: number;
  showCardZone: boolean;
  onChange: (next: AccountDraft) => void;
  /** Omitted when this is the only account: there would be nothing left to send. */
  onRemove?: () => void;
}) {
  const patch = (fields: Partial<AccountDraft>) =>
    onChange({ ...account, ...fields });

  if (account.status === "sent") {
    return (
      <fieldset aria-label={`Account ${position}`} className="mb-3">
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <Check aria-hidden className="text-primary size-4" strokeWidth={3} />
          <span>
            <strong className="text-foreground font-semibold">
              {account.label || `Account ${position}`}
            </strong>{" "}
            sent, {account.bank.files.length + account.card.files.length} file
            {account.bank.files.length + account.card.files.length === 1
              ? ""
              : "s"}
            .
          </span>
        </p>
      </fieldset>
    );
  }

  return (
    <fieldset
      aria-label={`Account ${position}`}
      // Only boxed up once there is more than one: a subbie sending a single account
      // should see the form they saw before this existed, not a card around everything.
      className={
        total > 1
          ? "border-border relative mb-4 rounded-lg border p-4"
          : undefined
      }
    >
      {/* <legend> must be the fieldset's FIRST child to be valid HTML, so the remove
          button cannot share a flex row with it and is positioned instead. The fieldset
          also carries an aria-label, which is what names the group when there is only
          one account and no legend is drawn. */}
      {total > 1 && (
        <legend className="mb-3 text-sm font-semibold">
          Account {position}
        </legend>
      )}
      {total > 1 && onRemove && (
        <Button
          type="button"
          variant="subtle-link"
          className="absolute top-4 right-4 h-auto w-auto p-0"
          aria-label={`Remove account ${position}`}
          onClick={onRemove}
        >
          <X aria-hidden className="size-4" />
        </Button>
      )}

      <div className="grid gap-4">
        <FormItem>
          <FormLabel>
            Which account?{" "}
            <span className="text-muted-foreground font-normal">
              (optional)
            </span>
          </FormLabel>
          <FormControl>
            <Input
              placeholder="e.g. Barclays current account"
              autoComplete="off"
              value={account.label}
              onChange={(e) => patch({ label: e.target.value })}
            />
          </FormControl>
        </FormItem>

        <div className="grid grid-cols-2 gap-3">
          <FormItem>
            <FormLabel>
              Period from{" "}
              <span className="text-muted-foreground font-normal">
                (optional)
              </span>
            </FormLabel>
            <FormControl>
              <DatePicker
                value={account.periodStart}
                onChange={(v) => patch({ periodStart: v })}
                aria-label={`Period from for account ${position}`}
              />
            </FormControl>
          </FormItem>
          <FormItem>
            <FormLabel>
              to{" "}
              <span className="text-muted-foreground font-normal">
                (optional)
              </span>
            </FormLabel>
            <FormControl>
              <DatePicker
                value={account.periodEnd}
                onChange={(v) => patch({ periodEnd: v })}
                aria-label={`Period to for account ${position}`}
              />
            </FormControl>
          </FormItem>
        </div>

        <BankStatementZone
          selected={zoneFor(account.bank, MAX_BANK_STATEMENT_FILES, (bank) =>
            patch({ bank, problem: null }),
          )}
        />

        {showCardZone && (
          <CardStatementZone
            selected={zoneFor(account.card, MAX_CARD_STATEMENT_FILES, (card) =>
              patch({ card, problem: null }),
            )}
          />
        )}
      </div>

      {(account.problem ?? account.failure) && (
        <FieldError className="mt-3 font-medium">
          {account.problem ?? account.failure}
        </FieldError>
      )}
    </fieldset>
  );
}
