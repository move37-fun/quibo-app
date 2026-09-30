import type { ComponentProps } from "react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";

/** A Questions money field with a pound sign that stays visible while typing. */
export function CurrencyInput(props: ComponentProps<typeof InputGroupInput>) {
  return (
    <InputGroup>
      <InputGroupAddon aria-hidden="true">
        <InputGroupText className="text-foreground">£</InputGroupText>
      </InputGroupAddon>
      <InputGroupInput
        aria-description="Amount in pounds sterling"
        {...props}
      />
    </InputGroup>
  );
}
