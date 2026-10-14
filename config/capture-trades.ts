import { TRADES } from "./trades";

/** Alphabetical capture choices, including Other, without creating new calculator pages. */
export const CAPTURE_TRADE_OPTIONS = [
  ...TRADES.filter((trade) => trade.id !== "other").map((trade) => ({
    value: trade.id,
    label: trade.name.charAt(0).toUpperCase() + trade.name.slice(1),
  })),
  { value: "builder", label: "Builder" },
  { value: "carpenter", label: "Carpenter" },
  { value: "joiner", label: "Joiner" },
  { value: "plasterer", label: "Plasterer" },
  { value: "painter-decorator", label: "Painter and decorator" },
  { value: "scaffolder", label: "Scaffolder" },
  { value: "tiler", label: "Tiler" },
  { value: "labourer", label: "Labourer" },
  { value: "window-fitter", label: "Window fitter" },
  { value: "welder", label: "Welder" },
  { value: "plant-operator", label: "Plant operator" },
  { value: "other", label: "Other" },
].sort((a, b) => a.label.localeCompare(b.label, "en-GB"));
