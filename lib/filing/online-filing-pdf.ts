import { measureText, PDF, rgb, StandardFonts } from "@libpdf/core";
import {
  SA_ONLINE_FILING_DEADLINE,
  SA_PAPER_FILING_DEADLINE,
} from "@/config/hmrc-boxes";
import {
  HMRC_DEADLINES_URL,
  HMRC_ONLINE_FILING_URL,
} from "@/config/online-filing";
import { BRAND, SURFACE } from "@/config/theme";
import {
  AMENDMENT_GUIDANCE_URL,
  type RevisionPdfContext,
} from "@/lib/return-revisions/filing-guidance";
import { BRANDMARK_PNG_BASE64 } from "./brandmark-png";

function color(hex: string) {
  return rgb(
    ...([1, 3, 5].map(
      (start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255,
    ) as [number, number, number]),
  );
}

/** Replace only the keep-back cover, including on historical paid packs. Stored
 * evidence and all official/calculation pages stay intact; no renderer is needed.
 * Loading the original also preserves its fixed metadata for deterministic output.
 */
export async function onlineFilingPdf(
  bytes: Uint8Array,
  taxYear: string,
  revision?: RevisionPdfContext,
): Promise<Uint8Array<ArrayBuffer>> {
  const doc = await PDF.load(bytes);
  if (doc.getPageCount() < 2)
    throw new Error("Return pack has no financial pages");
  doc.removePage(0);
  const page = doc.addPage({ size: "a4", insertAt: 0 });
  const left = 44;
  const width = page.width - left * 2;
  let y = page.height - 48;
  const ink = color(SURFACE.ink);
  const text = (value: string, size = 10, bold = false) => {
    const font = bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica;
    // Measure wrapping so no long instruction can collide with the next section.
    let line = "";
    for (const word of value.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && measureText(candidate, font, size) > width) {
        page.drawText(line, { x: left, y, size, font, color: ink });
        y -= size * 1.35;
        line = word;
      } else line = candidate;
    }
    if (line) {
      page.drawText(line, { x: left, y, size, font, color: ink });
      y -= size * 1.35;
    }
    y -= 6;
  };
  const link = (url: string) => {
    const baseline = y;
    text(url, 9);
    page.addLinkAnnotation({
      rect: { x: left, y: baseline - 3, width, height: 14 },
      uri: url,
      borderWidth: 0,
    });
  };
  // Match the print pages' 34px mark and 10px gap (CSS pixels to PDF points).
  // Draw only on this replacement cover, never on the retained HMRC pages.
  const logo = doc.embedPng(
    Uint8Array.from(atob(BRANDMARK_PNG_BASE64), (char) => char.charCodeAt(0)),
  );
  page.drawImage(logo, { x: left, y: y - 5, width: 25.5, height: 25.5 });
  page.drawText("Quibo", {
    x: left + 25.5 + 7.5,
    y,
    size: 23,
    font: StandardFonts.HelveticaBold,
    color: ink,
  });
  y -= 23 * 1.35 + 6;
  page.drawRectangle({
    x: left,
    y: y + 2,
    width,
    height: 3,
    color: color(BRAND.amber),
  });
  y -= 20;
  const filed = revision?.filingStatus === "filed";
  text(
    filed
      ? "Update your filed return with HMRC"
      : "File your return online with HMRC",
    20,
    true,
  );
  text(`Your ${taxYear} filing guide. Keep this PDF for reference.`, 11);
  text(
    filed
      ? "Use these revised figures to correct your existing return. Follow HMRC's amendment process for how you originally filed. Keep this guide and the calculation pages for your records."
      : "Use the figures in this pack to complete your online Self Assessment. Do not print, sign or post this pack, or try to upload the PDF to HMRC.",
  );
  text(
    filed
      ? "You have already filed this return. Update your existing return using HMRC's amendment process and check the applicable time limits. Updating Quibo does not amend your return with HMRC."
      : taxYear === "2025/26"
        ? `For 2025/26, the standard paper deadline is ${SA_PAPER_FILING_DEADLINE}. A paper return received after that date may incur a penalty. The standard online deadline is ${SA_ONLINE_FILING_DEADLINE}, at 11:59pm.`
        : "Check HMRC's deadline for this tax year. Filing online does not remove a penalty if your deadline has already passed.",
  );
  text(
    filed ? "1. Read HMRC's amendment guidance" : "1. Open HMRC and sign in",
    12,
    true,
  );
  link(filed ? AMENDMENT_GUIDANCE_URL : HMRC_ONLINE_FILING_URL);
  text(
    filed
      ? "Use the instructions for how you originally filed, online, on paper or through software. Check HMRC's amendment time limits before making changes."
      : `Choose the ${taxYear} return. You need your UTR and HMRC sign-in details. If this is your first return, follow the registration guidance on that page.`,
  );
  text("2. Complete your details and self-employment section", 12, true);
  text(
    filed
      ? "Check your personal and business details and complete any blank fields required for your amendment. If you filed on paper, follow HMRC's instructions for corrected official pages. Never send this guide or the calculation pages."
      : "Enter your personal and business details on HMRC's website, including your business dates and repayment bank details when asked. Blank identity fields in this PDF are expected. Answer all questions for your circumstances, including other income.",
  );
  text("3. Transfer your figures into the matching fields", 12, true);
  text(
    "Use the Self-employment (short) pages marked SES 1 and SES 2 in this PDF. Match by the field description; online screens may use different labels. Enter each figure once. Use whole-pound amounts without a £ sign or commas.",
  );
  const rows = [
    ["Turnover / business income", "SES 1, box 9 (before CIS deductions)"],
    ["Other business income", "SES 1, box 10, if populated"],
    ["Total allowable expenses", "SES 1, box 20 (use the total option)"],
    ["Zero-emission car allowance", "SES 2, box 24.1, if populated"],
    ["Other capital allowances", "SES 2, box 25, if populated"],
    ["CIS deductions taken by contractors", "SES 2, box 38"],
  ];
  for (const [label, source] of rows) {
    page.drawText(label, {
      x: left,
      y,
      size: 9,
      font: StandardFonts.HelveticaBold,
      color: ink,
    });
    page.drawText(source, {
      x: left + 235,
      y,
      size: 9,
      font: StandardFonts.Helvetica,
      color: ink,
    });
    y -= 21;
  }
  y -= 3;
  text(
    "Do not claim the expenses again as individual items, or also claim the trading allowance. Compare HMRC's calculated profit with boxes 21, 28 and 31. Calculation pages explain your figures; do not paste their commentary or add their totals again.",
    9,
  );
  text("4. Check, submit and save confirmation", 12, true);
  text(
    filed
      ? "Check the corrections against your records and submit your amendment using the method HMRC requires. Keep confirmation or proof of posting. Updating Quibo and downloading this PDF does not amend your return with HMRC."
      : "Check every entry against your records, complete any other sections HMRC requires, then submit on HMRC's website. Save the submission confirmation. Paying Quibo and downloading this PDF does not submit your return. HMRC decides your final tax and repayment.",
  );
  link(HMRC_DEADLINES_URL);
  if (y < 35) throw new Error("Online filing guide exceeds one page");
  return new Uint8Array(await doc.save());
}
