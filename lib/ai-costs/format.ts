/** Format decimal-string nanodollars without sacrificing precision to JavaScript numbers. */
export function formatAiCost(nanoUsd: string, detail = false): string {
  const amount = BigInt(nanoUsd);
  const unit = detail ? 1000n : 10000000n;
  if (amount > 0n && amount < unit)
    return detail ? "< US$0.000001" : "< US$0.01";
  const digits = detail ? 6 : 2;
  const scale = detail ? 1000000n : 100n;
  const rounded = (amount + unit / 2n) / unit;
  const whole = (rounded / scale)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (rounded % scale).toString().padStart(digits, "0");
  return `US$${whole}.${detail ? fraction.replace(/0+$/, "") || "0" : fraction}`;
}
