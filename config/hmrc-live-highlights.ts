/** Coordinates on the untouched, full-resolution HMRC captures. */
type Rect = readonly [x: number, y: number, width: number, height: number];
type View = { width: number; height: number; areas: readonly Rect[] };
type Highlight = { target: string; desktop: View; mobile: View };

const desktop = (height: number, ...areas: Rect[]): View => ({
  width: 1440,
  height,
  areas,
});
const mobile = (height: number, ...areas: Rect[]): View => ({
  width: 390,
  height,
  areas,
});

export const HMRC_LIVE_HIGHLIGHTS: Record<string, Highlight> = {
  "00_amend_entry_point": {
    target: "the tax year and Amend this return link",
    desktop: desktop(229, [275, 56, 280, 34], [275, 103, 180, 34]),
    mobile: mobile(235, [48, 45, 255, 31], [48, 83, 170, 31]),
  },
  "01_amendment_welcome": {
    target: "the amendment choices",
    desktop: desktop(1779, [231, 1100, 610, 310]),
    mobile: mobile(2388, [8, 1175, 374, 340]),
  },
  "02_choose_amend_figures": {
    target: "Amend a figure(s) you have already submitted, then Next",
    desktop: desktop(1779, [232, 1195, 510, 62], [318, 1421, 85, 53]),
    mobile: mobile(2388, [8, 1275, 360, 68], [8, 1594, 374, 54]),
  },
  "03_amendment_progress": {
    target:
      "the self-employment links for income, allowances, adjustments, CIS deductions and summary",
    desktop: desktop(
      2920,
      [232, 1250, 540, 140],
      [232, 1428, 540, 50],
      [232, 1568, 540, 50],
    ),
    mobile: mobile(
      3107,
      [8, 1140, 370, 145],
      [8, 1325, 370, 50],
      [8, 1450, 370, 52],
    ),
  },
  "04_amend_income": {
    target:
      "turnover, other business income, the single-total choice and total allowable expenses",
    desktop: desktop(
      1960,
      [232, 425, 545, 90],
      [232, 565, 545, 90],
      [232, 1095, 410, 65],
      [232, 1285, 410, 95],
    ),
    mobile: mobile(
      2383,
      [8, 329, 374, 104],
      [8, 493, 374, 103],
      [8, 1019, 374, 70],
      [8, 1190, 374, 91],
    ),
  },
  "05_amend_capital_allowances": {
    target: "zero-emission car allowance and other capital allowances",
    desktop: desktop(2312, [232, 1057, 510, 88], [232, 1227, 510, 88]),
    mobile: mobile(2645, [8, 928, 374, 88], [8, 1091, 374, 89]),
  },
  "06_amend_adjustments": {
    target: "net business profit and total taxable profits",
    desktop: desktop(1706, [232, 617, 640, 66], [232, 1082, 640, 66]),
    mobile: mobile(2037, [8, 497, 374, 70], [8, 922, 374, 77]),
  },
  "07_amend_cis_deductions": {
    target: "deductions on contractor payment statements",
    desktop: desktop(1178, [232, 580, 585, 118]),
    mobile: mobile(1619, [8, 523, 374, 122]),
  },
  "08_amend_self_employment_summary": {
    target: "the business totals and taxable profits",
    desktop: desktop(1484, [232, 429, 644, 415]),
    mobile: mobile(1972, [8, 326, 374, 548]),
  },
  "09_amend_check_return": {
    target: "the self-employment entries to check, then Next",
    desktop: desktop(3252, [232, 1360, 540, 590], [232, 2885, 76, 61]),
    mobile: mobile(3380, [8, 1150, 374, 590], [8, 2538, 374, 55]),
  },
  "10_amend_calculation_summary": {
    target: "the calculation totals and Save and continue",
    desktop: desktop(1901, [232, 586, 646, 260], [232, 1537, 190, 62]),
    mobile: mobile(2361, [8, 502, 374, 227], [8, 1505, 374, 55]),
  },
  "11_amend_full_calculation": {
    target: "profit from self-employment and the full tax calculation",
    desktop: desktop(2351, [232, 640, 646, 50], [232, 1045, 646, 500]),
    mobile: mobile(2826, [8, 541, 374, 48], [8, 880, 374, 680]),
  },
  "12_amend_save_return": {
    target: "the save-copy controls and Save and continue",
    desktop: desktop(1824, [232, 686, 220, 92], [232, 1460, 190, 60]),
    mobile: mobile(2169, [8, 582, 374, 174], [8, 1312, 374, 54]),
  },
  "13_amend_declaration_stop_here": {
    target:
      "the final declaration and Submit control, shown before any submission",
    desktop: desktop(1236, [232, 743, 620, 110], [232, 874, 102, 56]),
    mobile: mobile(1612, [8, 631, 374, 112], [8, 754, 374, 56]),
  },
  "26_single_total_expenses": {
    target: "the single-total choice and total allowable expenses field",
    desktop: desktop(2000, [232, 1142, 430, 70], [232, 1330, 430, 95]),
    mobile: mobile(2408, [8, 1046, 374, 70], [8, 1213, 374, 95]),
  },
};
