// Keep purchased form assets when a later year becomes eligible for new returns.
// A year is added here only after its form layout and financial map are signed off.
export const RETAINED_RETURN_TEMPLATES: Readonly<
  Record<string, { sa100: string; sa103s: string }>
> = {
  "2025/26": { sa100: "/hmrc/SA100-2026.pdf", sa103s: "/hmrc/SA103S-2026.pdf" },
};
