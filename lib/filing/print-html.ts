import { BRAND, SURFACE } from "@/config/theme";
import type { PrintModel } from "./print-model";
import {
  HANDWRITTEN_BLANKS_HEADING,
  PREPARE_AND_POST_NOTICE,
  STANDARD_COVER_KEEP_BACK,
  STANDARD_COVER_PREPARED_BY,
} from "./sa103s-return";
export type PrintAssets = { logoDataUrl: string; fontDataUrl: string };

/** Escape customer evidence as text, including attribute delimiters. */
export const escapePrintText = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const money = (pence: number) =>
  (pence / 100).toLocaleString("en-GB", { style: "currency", currency: "GBP" });

/** Self-contained print documents; resources never depend on the customer's browser. */
export function renderPrintDocuments(model: PrintModel, assets: PrintAssets) {
  if (
    !/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/.test(assets.logoDataUrl) ||
    !/^data:font\/ttf;base64,[A-Za-z0-9+/=]+$/.test(assets.fontDataUrl)
  )
    throw new Error("Invalid print assets");
  const e = escapePrintText;
  const css = `@font-face{font-family:Quibo;src:url('${assets.fontDataUrl}') format('truetype');font-weight:200 900;font-display:block}
@page{size:A4;margin:16mm 16mm 22mm}*{box-sizing:border-box}body{font-family:Quibo,sans-serif;font-size:10pt;line-height:1.4;color:${SURFACE.ink};margin:0}h1{font-size:23pt;line-height:1.15;margin:10px 0}h2{font-size:13pt;margin:18px 0 7px;break-after:avoid}h3{font-size:11pt;break-after:avoid}p{margin:6px 0;orphans:2;widows:2}header{display:flex;align-items:center;gap:10px;border-bottom:2px solid ${BRAND.amber};padding-bottom:12px}header img{width:34px;height:34px}.wordmark{font-size:24pt;font-weight:850}.eyebrow{font-size:9pt;font-weight:800;letter-spacing:1px}.notice{background:${SURFACE.paperDim};border-left:3px solid ${BRAND.amber};padding:8px 12px;margin:14px 0}.notice h2{margin:0 0 6px}.cover{font-size:9pt;line-height:1.3}.cover h1{font-size:21pt}.cover li{padding-left:3px;margin-bottom:6px}.cover ol{padding-left:20px}.muted{color:${SURFACE.slateLight};font-size:8pt}table{border-collapse:collapse;width:100%;table-layout:fixed;margin:8px 0 12px}thead{display:table-header-group}th{background:${SURFACE.paperDim};text-align:left;font-size:9pt;border-bottom:2px solid ${SURFACE.ink};padding:7px}td{border-bottom:1px solid ${SURFACE.border};padding:7px;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap}tr{break-inside:avoid}.oversized{break-inside:auto}th:last-child,td:last-child{width:18%;text-align:right}.reason{font-size:9pt;margin-top:5px}.total{font-weight:800}.formula{background:${SURFACE.paperDim};padding:8px 12px}.working{white-space:pre-wrap;overflow-wrap:anywhere}@media print{body{print-color-adjust:exact;-webkit-print-color-adjust:exact}}`;
  const header = `<header><img src="${assets.logoDataUrl}" alt=""><span class="wordmark">Quibo</span></header>`;
  const document = (body: string, className = "") =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Quibo return records</title><style>${css}</style></head><body class="${className}">${body}</body></html>`;
  const coverHtml = document(
    `${header}<p class="eyebrow">DO NOT POST THIS PAGE</p><h1>${e(model.title)}</h1><p>SA100 with SA103S (Self-employment, short), tax year ${e(model.taxYear)}</p><p>${e(model.business)}</p><p>${e(STANDARD_COVER_KEEP_BACK)}</p>${model.guidance ? `<div class="notice"><p>${e(model.guidance)}</p>${model.guidanceUrl ? `<p class="working">${e(model.guidanceUrl)}</p>` : ""}</div>` : ""}${model.blanksNotice ? `<div class="notice"><h2>${e(HANDWRITTEN_BLANKS_HEADING)}</h2><p>${e(model.blanksNotice)}</p></div>` : ""}${model.filed ? "" : `<h2>Before you post it</h2><ol>${model.checklist.map((item) => `<li>${e(item)}</li>`).join("")}</ol>`}<h2>What we filled in for you</h2><p>${e(PREPARE_AND_POST_NOTICE)}</p><p class="muted">${e(STANDARD_COVER_PREPARED_BY)} Declaration wording version ${e(model.declarationVersion)}.</p>`,
    "cover",
  );
  const intro = model.blocks
    .map((block) =>
      block.kind === "heading"
        ? `<h2>${e(block.text)}</h2>`
        : `<p>${e(block.text)}</p>`,
    )
    .join("");
  const rows = model.rows
    .map((row) => {
      const inputs = row.inputs.filter(
        (input) =>
          !row.expenseDetails?.some((detail) =>
            input.startsWith(`${detail.source}:`),
          ) &&
          !row.expenseBreakdown?.some(
            (component) => input === `${component.label} ${component.amount}`,
          ),
      );
      const components = row.expenseBreakdown?.length
        ? `<h3>Expense components (these amounts make up the total)</h3><table><thead><tr><th>Component</th><th>Amount</th></tr></thead><tbody>${row.expenseBreakdown.map((component) => `<tr><td>${e(component.label)}</td><td>${e(component.amount)}</td></tr>`).join("")}</tbody></table>`
        : "";
      const groups =
        model.groups.find((group) => group.rowId === row.id)?.categories ?? [];
      const sources = groups.length
        ? `<p>Expense categories and source working (explain the components above; do not add them again):</p>${groups.map((group) => `<h3>${e(group.label)} subtotal: ${money(group.subtotal)}</h3><table><thead><tr><th style="width:30%">Source</th><th>Calculation and explanation</th><th>Claimed</th></tr></thead><tbody>${group.items.map((detail) => `<tr${detail.source.length + detail.working.length + (detail.reason?.length ?? 0) > 800 ? ' class="oversized"' : ""}><td>${e(detail.source)}</td><td>${e(detail.working)}${detail.reason ? `<div class="reason">${e(detail.reason)}</div>` : ""}</td><td>${money(detail.claimedPence)}</td></tr>`).join("")}</tbody></table>`).join("")}`
        : "";
      return `<section><h2>${e(row.label)}</h2>${inputs.map((input) => `<p class="working">${e(input)}</p>`).join("")}${components}${row.expenseTotalPence !== undefined ? `<p class="total">Exact expense total before whole-pound rounding: ${money(row.expenseTotalPence)}</p>` : ""}${sources}<p class="working formula">Working: ${e(row.formula)}</p><p class="total">Result: ${e(row.result)}. Used in: ${e(row.destination)}.</p>${row.reason ? `<p>${e(row.reason)}</p>` : ""}</section>`;
    })
    .join("");
  const answers = model.rows.length
    ? `<h2>Your confirmed answers</h2>${(model.answers.length ? model.answers : ["No additional answers were recorded."]).map((answer) => `<p class="working">${e(answer)}</p>`).join("")}`
    : "";
  const appendixHtml = document(
    `${header}<h1>Calculation and answers record</h1>${intro}${rows}${answers}`,
  );
  const footerHtml = `<!doctype html><html><head><meta charset="utf-8"><style>@font-face{font-family:Quibo;src:url('${assets.fontDataUrl}')}body{font-family:Quibo;font-size:8pt;color:${SURFACE.ink};margin:0}.footer{width:100%;padding:0 16mm;display:flex;justify-content:space-between}</style></head><body><div class="footer"><span>Quibo | Keep for your records</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div></body></html>`;
  return { coverHtml, appendixHtml, footerHtml };
}
