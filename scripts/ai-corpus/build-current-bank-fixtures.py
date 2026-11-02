"""Reconstruct marked GBP test ledgers using the supplied specimens' page geometry.

Run with Python + PyMuPDF 2.1. Originals are read only from the historical corpus.
All source text and images are removed before inserting fictional content; only
explicitly reviewed logo crops and non-text vector decoration are carried over.
"""
from pathlib import Path
from datetime import date, timedelta
import hashlib
import json
import re
import pymupdf as fitz

ROOT = Path(__file__).resolve().parents[2] / "test/fixtures/ai-intake-corpus"
GROUP = "11-current-bank-statements"
MARK = "SYNTHETIC TEST DOCUMENT / NOT A REAL BANK STATEMENT"

# First/continuation table baselines, transaction pages, column order, left/right
# bounds, description start and amount-column starts come from source inspection.
PROFILES = {
    "bank-of-scotland": (440, 100, [0], "inout", 75, 535, 145, 365, 425, 485),
    "barclays": (365, 78, [0, 1], "outin", 50, 430, 100, 290, 335, 380),
    "first-direct": (420, 100, [0], "outin", 69, 566, 150, 385, 450, 510),
    "halifax": (340, 165, [0, 1, 2], "inout", 57, 538, 122, 325, 400, 475),
    "handelsbanken": (415, 410, [0, 1], "outin", 30, 560, 120, 300, 395, 485),
    "hsbc": (444, 100, [0, 1], "outin", 69, 566, 150, 385, 450, 510),
    "ifast-global-bank": (280, 280, [1], "inout", 39, 556, 115, 340, 410, 485),
    "kroo-bank": (408, 100, [0], "outin", 36, 547, 125, 370, 430, 490),
    "lloyds": (327, 165, [0, 1, 2, 3], "inout", 57, 539, 122, 325, 400, 475),
    "metro-bank": (542, 125, [0, 1], "outin", 45, 548, 125, 350, 420, 490),
    "monzo": (444, 100, list(range(9)), "signed", 70, 532, 130, 410, 410, 480),
    "nationwide": (310, 100, [0], "outin", 64, 408, 103, 280, 320, 365),
    "natwest": (330, 96, [0, 1, 2], "inout", 58, 534, 115, 355, 415, 480),
    "revolut": (508, 143, [0, 1, 2], "outin", 40, 556, 105, 360, 425, 490),
    "royal-bank-of-scotland": (256, 100, [0], "inout", 38, 573, 145, 395, 455, 515),
    "skrill": (309, 100, [0], "inout", 38, 800, 210, 450, 515, 735),
    "standard-chartered": (241, 106, [0, 1], "outin", 80, 530, 135, 340, 405, 475),
    "starling-bank": (310, 100, [0, 1, 2], "inout", 30, 566, 155, 410, 460, 515),
    "the-co-operative-bank": (199, 100, [0], "inout", 59, 538, 115, 350, 420, 485),
    "ulster-bank": (330, 96, [0, 1, 2, 3], "inout", 58, 534, 115, 355, 415, 480),
    "virgin-money": (178, 100, [0], "outin", 20, 577, 107, 390, 450, 515),
    "wise": (410, 100, [0], "signed", 29, 566, 105, 440, 440, 510),
}
COLORS = {
    "barclays": (0, .55, .73), "kroo-bank": (.16, .32, .59),
    "nationwide": (.16, .34, .64), "royal-bank-of-scotland": (.03, .20, .42),
    "natwest": (.85, .85, .85), "ulster-bank": (.85, .85, .85),
    "monzo": (.92, .92, .92), "starling-bank": (1, 1, 1),
    "standard-chartered": (0, .52, .70), "ifast-global-bank": (0, .55, .60),
}
# Narrow source crops contain bank branding only, never account data.
LOGOS = {
    "bank-of-scotland": (370, 45, 570, 120), "barclays": (45, 20, 210, 65),
    "first-direct": (285, 28, 345, 200), "halifax": (55, 20, 155, 72),
    "handelsbanken": (175, 20, 405, 52), "hsbc": (40, 20, 275, 80),
    "ifast-global-bank": (25, 20, 160, 85), "kroo-bank": (30, 30, 150, 75),
    "lloyds": (30, 23, 260, 70), "metro-bank": (415, 20, 560, 85),
    "monzo": (65, 100, 215, 145), "nationwide": (410, 20, 580, 100),
    "natwest": (420, 20, 560, 85), "revolut": (35, 35, 205, 125),
    "royal-bank-of-scotland": (35, 27, 180, 85), "skrill": (35, 25, 145, 70),
    "standard-chartered": (430, 30, 560, 95), "starling-bank": (30, 20, 190, 75),
    "the-co-operative-bank": (15, 25, 200, 85), "ulster-bank": (410, 28, 550, 80),
    "virgin-money": (485, 20, 587, 90), "wise": (27, 24, 130, 58),
}
# Identity and summary positions measured from the first source pages.
HEADERS = {
 "bank-of-scotland":(80,150,80,310), "barclays":(55,150,440,190),
 "first-direct":(70,170,376,205), "halifax":(57,130,330,245),
 "handelsbanken":(35,180,335,310), "hsbc":(70,170,376,220),
 "ifast-global-bank":(39,100,340,185), "kroo-bank":(36,150,338,190),
 "lloyds":(57,130,330,245), "metro-bank":(45,190,350,250),
 "monzo":(70,175,330,200), "nationwide":(64,155,425,295),
 "natwest":(58,130,335,155), "revolut":(40,155,40,365),
 "royal-bank-of-scotland":(38,150,350,155), "skrill":(560,105,38,255),
 "standard-chartered":(80,130,314,145), "starling-bank":(30,105,312,135),
 "the-co-operative-bank":(59,100,59,151), "ulster-bank":(58,130,335,155),
 "virgin-money":(20,55,20,120), "wise":(29,230,350,265),
}
STRIPED = {"barclays","monzo","nationwide","natwest","ulster-bank","royal-bank-of-scotland","standard-chartered"}
DARK_HEADERS = {"barclays","kroo-bank","nationwide","royal-bank-of-scotland","standard-chartered","ifast-global-bank"}
TYPE_X = {"halifax":280,"lloyds":280,"virgin-money":330,"starling-bank":95,"royal-bank-of-scotland":95,"first-direct":115}

ROW_HEIGHT = {"halifax":25,"first-direct":17,"handelsbanken":24,"monzo":28,"natwest":22,"ulster-bank":22,"starling-bank":18,"wise":30,"the-co-operative-bank":24,"barclays":24,"revolut":24}
COLUMN_LABELS = {
 "first-direct":("Payment type and details","Paid out","Paid in"),
 "hsbc":("Payment type and details","Paid out","Paid in"),
 "handelsbanken":("DETAILS","PAYMENTS","RECEIPTS"),
 "kroo-bank":("Description","Out","In"),
 "nationwide":("Description","Out","In"),
 "natwest":("Description","Paid in","Withdrawn"),
 "ulster-bank":("Description","Paid in","Withdrawn"),
 "royal-bank-of-scotland":("Description","Paid in","Paid out"),
 "standard-chartered":("Description","Withdrawal","Deposit"),
 "virgin-money":("Description","Debits","Credits"),
 "starling-bank":("TRANSACTION","IN","OUT"),
 "skrill":("Transaction details","(+) GBP","(-) GBP"),
}

MERCHANTS = [
    ("FABLE BUILD CONTRACTOR", 240000, None, None),
    ("ROOKVALE POWER TOOLS", None, 12995, "tools_and_equipment"),
    ("FABLE TIMBER SUPPLIES", None, 8670, "materials"),
    ("MEREVALE DIESEL FUEL", None, 6850, "motor_and_fuel"),
    ("FABLE SAFETY BOOTS", None, 4799, "protective_clothing"),
    ("ROOKVALE ACCOUNTANTS", None, 7500, "professional_fees"),
    ("MEREVALE HOME CINEMA", None, 1499, "personal"),
    ("FABLE FAMILY GROCERIES", None, 6378, "personal"),
]


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2) + "\n")


def money(pence):
    return f"{'-' if pence < 0 else ''}{abs(pence)//100:,}.{abs(pence)%100:02d}"


def text(page, x, y, value, size=8, color=(0, 0, 0), right=None, font="helv"):
    if right is not None:
        x = right - fitz.get_text_length(value, fontname=font, fontsize=size)
    page.insert_text((x, y), value, fontsize=size, fontname=font, color=color)


def clear(page, rect):
    page.add_redact_annot(fitz.Rect(rect), fill=(1, 1, 1))
    page.apply_redactions(images=2, graphics=1)


def ledger(index, count):
    # Individual amounts vary, including cents, so omitted/duplicated rows cannot
    # hide behind repeated sums. Credits precede spending in each eight-row cycle.
    opening = -261 if index == 18 else 120000 + index * 137
    balance = opening
    rows = []
    start = date(2026, 5, 1)
    for n in range(count):
        description, incoming, outgoing, category = MERCHANTS[(n + (1 if index == 18 else 0)) % len(MERCHANTS)]
        incoming = incoming + index * 101 + n * 7 if incoming else None
        outgoing = outgoing + index * 3 + n if outgoing else None
        balance += (incoming or 0) - (outgoing or 0)
        rows.append(dict(date=(start + timedelta(days=n * 29 // max(1, count-1))).isoformat(),
                         description=description, moneyInPence=incoming,
                         moneyOutPence=outgoing, runningBalancePence=balance))
    return dict(accountLabel="Synthetic GBP current account", accountNumberLast4=f"{index+101:04}",
                periodStart="2026-05-01", periodEnd="2026-05-31",
                openingBalancePence=opening, closingBalancePence=balance,
                transactions=rows, unreadable=[])


def watermark(page):
    w, h = page.rect.width, page.rect.height
    page.draw_rect(fitz.Rect(0, 0, w, 19), color=None, fill=(.65, 0, 0))
    text(page, (w-fitz.get_text_length(MARK, fontsize=10))/2, 13, MARK, 10, (1, 1, 1))
    page.draw_rect(fitz.Rect(0, h-20, w, h), color=None, fill=(.65, 0, 0))
    text(page, (w-fitz.get_text_length(MARK, fontsize=10))/2, h-7, MARK, 10, (1, 1, 1))
    # Two large pale lines remain unmistakable without obscuring column values.
    for y, label in [(h*.53, "SYNTHETIC TEST DOCUMENT"), (h*.53+25, "NOT A REAL BANK STATEMENT")]:
        text(page, (w-fitz.get_text_length(label, fontsize=23))/2, y, label, 23, (.92, .77, .77))


def build(provider, index):
    profile = PROFILES[provider]
    top, continuation, pages, order, left, right, desc, first, second, bal = profile
    original = ROOT / "10-uk-bank-statements" / provider / "inputs/bank.pdf"
    source = fitz.open(original)
    folder = ROOT / GROUP / provider
    folder.mkdir(parents=True, exist_ok=True)
    # Match pagination and density without letting repaired tables overlap footer.
    row_height = ROW_HEIGHT.get(provider, 21)
    counts = [max(8, min(24, int((source[p].rect.height-95-(top if p == 0 else continuation))/row_height)-2)) for p in pages]
    if provider == "wise": counts = [10]
    truth = ledger(index, sum(counts))
    if provider in {"barclays", "revolut"}:
        for n, tx in enumerate(truth["transactions"]):
            tx["description"] += f" REF {9000000+n}"
    printed_balances = {}
    dump(folder / "inputs/source.json", truth)
    logo_rect = fitz.Rect(LOGOS[provider])
    logo = source[0].get_pixmap(clip=logo_rect, matrix=fitz.Matrix(2, 2)).tobytes("png")
    output = fitz.open()
    display = list(reversed(truth["transactions"])) if provider == "monzo" else truth["transactions"]
    cursor = 0
    removed_images = set()
    for page_no, src_page in enumerate(source):
        # Discard source text, image objects, annotations, metadata and embedded
        # data, retaining vector table rules/surfaces only. No hidden originals.
        for image in src_page.get_images(full=True):
            if image[0] not in removed_images:
                src_page.delete_image(image[0])
                removed_images.add(image[0])
        for block in src_page.get_text("blocks"):
            src_page.add_redact_annot(fitz.Rect(block[:4]), fill=(1, 1, 1))
        src_page.apply_redactions(images=1, graphics=0)
        output.insert_pdf(source, from_page=page_no, to_page=page_no, links=False, annots=False)
        page = output[-1]
        w, h = page.rect.width, page.rect.height
        # Header rectangles are rebuilt at source-aligned positions. Clearing the
        # old decoration here prevents empty boxes suggesting a second account.
        clear(page, (0, 19, w, (top if page_no == 0 else continuation)-18))
        if page_no == 0:
            page.insert_image(logo_rect, stream=logo)
        else:
            text(page, left, 43, provider.replace("-", " ").title(), 11, font="hebo")
        if page_no == 0:
            nx, ny, sx, sy = HEADERS[provider]
            text(page, nx, ny, f"CASEY FABLE - TEST HOLDER {index+1:02}", 9)
            text(page, nx, ny+14, "1 EXAMPLE WALK", 8)
            text(page, nx, ny+27, "TESTVILLE ZZ1 1ZZ", 8)
            text(page, nx, ny+44, f"Account 0000{index+101:04} / 00-00-00", 8)
            labels = [("Opening balance", truth["openingBalancePence"]),
                      ("Money in", sum(t["moneyInPence"] or 0 for t in display)),
                      ("Money out", sum(t["moneyOutPence"] or 0 for t in display)),
                      ("Closing balance", truth["closingBalancePence"])]
            if provider in {"virgin-money", "the-co-operative-bank", "revolut", "skrill"}:
                for j, (label, value) in enumerate(labels):
                    x = left+j*(right-left)/4
                    text(page, x, sy, label, 7)
                    text(page, x, sy+14, "GBP "+money(value), 8)
            else:
                summary_right = min(w-25, sx+200)
                page.draw_rect(fitz.Rect(sx-4,sy-15,summary_right+3,sy+60), color=(.6,.6,.6), fill=(.97,.97,.97), width=.4)
                text(page, sx, sy-4, "Account summary (GBP)", 8, font="hebo")
                for j,(label,value) in enumerate(labels):
                    text(page, sx, sy+11+j*14, label, 8)
                    text(page, 0, sy+11+j*14, money(value), 8, right=summary_right)
            period_y = top-36
            if provider == "nationwide": period_y = 270
            if provider == "monzo": period_y = 375
            if provider == "the-co-operative-bank": period_y = 180
            if provider == "virgin-money": period_y = 154
            text(page, left, period_y, "01 May 2026 to 31 May 2026 | GBP current account", 9, font="hebo")
        else:
            text(page, left, 59, f"CASEY FABLE - FICTIONAL TEST HOLDER {index+1:02}", 8)
            text(page, left, 73, f"Account 0000{index+101:04} | 00-00-00 | GBP | 01 May - 31 May 2026", 8)
        if page_no not in pages:
            clear(page, (0, 140 if page_no else 560, w, h-25))
            text(page, left, 590 if page_no == 0 else 170, "Internal synthetic statement information", 12, font="hebo")
            for j, line in enumerate([
                "This page retains the source document's information-page position.",
                "The account holder, account identifiers and all transactions are fictional.",
                "This document is solely for internal parser and categoriser testing.",
                "No funds, bank relationship, deposit protection or payment rights exist.",
                "Only the posted transaction pages form the synthetic ledger.",
                "Statement period: 01 May 2026 to 31 May 2026. Currency: GBP.",
            ]):
                text(page, left, (620 if page_no == 0 else 205)+j*24, line, 8)
        else:
            table_y = top if page_no == 0 else continuation
            if provider == "handelsbanken" and page_no > 0:
                text(page, left, 150, "Same fictional account continued; GBP only", 10)
            clear(page, (left-3, table_y-16, right+3, h-45))
            color = COLORS.get(provider, (.88, .88, .88))
            page.draw_rect(fitz.Rect(left-2, table_y-13, right+2, table_y+3), color=None, fill=color)
            labels = COLUMN_LABELS.get(provider, ("Description", "Money in" if order == "inout" else "Money out", "Money out" if order == "inout" else "Money in"))
            headings = [(110 if provider == "skrill" else left, "Date"), (desc, labels[0]), (bal, "Balance")]
            if provider == "skrill": headings += [(38,"Test ID"),(165,"Type"),(575,"CCY"),(610,"FX"),(640,"Recipient"),(690,"Status")]
            if order == "signed": headings += [(first, "Amount GBP")]
            else: headings += [(first, labels[1]),
                               (second, labels[2])]
            if provider in TYPE_X:
                headings.append((TYPE_X[provider], "Type"))
            if provider == "starling-bank":
                headings = [(x,label) for x,label in headings if x != bal]
                text(page,bal,table_y-10,"END OF DAY",6,font="hebo")
                text(page,bal,table_y-2,"ACCOUNT BALANCE",5,font="hebo")
            if provider == "wise": headings = [(desc,"Transaction details"),(first,"Amount GBP"),(bal,"Balance")]
            for x, label in headings: text(page, x, table_y-2, label, 7, ((1,1,1) if provider in DARK_HEADERS else (0,0,0)), font="hebo")
            n = counts[pages.index(page_no)]
            rows = display[cursor:cursor+n]
            y = table_y+18
            prior = truth["openingBalancePence"] if cursor == 0 else display[cursor-1]["runningBalancePence"]
            if provider != "monzo":
                text(page, desc, y, "BALANCE BROUGHT FORWARD", 7)
                text(page, 0, y, money(prior), 8, right=right)
                y += 18
            for row_no, row in enumerate(rows):
                if row_no % 2 == 0 and provider in STRIPED:
                    page.draw_rect(fitz.Rect(left-2, y-11, right+2, y+8), color=None, fill=(.95,.96,.97))
                if provider in {"natwest", "ulster-bank", "barclays"}:
                    ds = date.fromisoformat(row["date"]).strftime("%d %b %y")
                else: ds = date.fromisoformat(row["date"]).strftime("%d/%m/%y")
                if provider != "wise": text(page, 110 if provider == "skrill" else left, y, ds, 7)
                else: text(page,left,y+11,date.fromisoformat(row["date"]).strftime("%d %B %Y"),7)
                if provider == "skrill":
                    for x, val in [(38,f"{9000000000+cursor+row_no}"),(165,"TRANSFER"),(575,"GBP"),(610,"-"),(640,"FICTIONAL"),(690,"POSTED")]:
                        text(page,x,y,val,6)
                if provider in TYPE_X:
                    text(page, TYPE_X[provider], y, "BGC" if row["moneyInPence"] else "CARD", 6)
                description = row["description"]
                size = min(9, ((TYPE_X[provider] if TYPE_X.get(provider,0)>desc else first)-desc-8)/fitz.get_text_length(description, fontsize=1))
                if provider in {"barclays","revolut"}:
                    merchant, reference = description.split(" REF ")
                    text(page,desc,y,merchant,size)
                    text(page,desc,y+10,"REF "+reference,7)
                elif provider == "wise":
                    text(page,left,y,description,8)
                elif provider in {"natwest", "ulster-bank", "monzo"}:
                    words = description.rsplit(" ",1)
                    text(page,desc,y,words[0],8)
                    text(page,desc,y+9,words[1],8)
                else:
                    text(page, desc, y, description, size, font="cour" if provider == "handelsbanken" else "helv")
                if order == "signed":
                    value = (row["moneyInPence"] or 0) - (row["moneyOutPence"] or 0)
                    text(page, 0, y, money(value), 8, right=bal-10)
                else:
                    values = [row["moneyInPence"], row["moneyOutPence"]]
                    if order == "outin": values.reverse()
                    for value, end in zip(values, [505,565] if provider == "skrill" else [second-10, bal-10]):
                        if value is not None: text(page, 0, y, money(value), 8, right=end)
                printed_balance = money(row["runningBalancePence"])
                if provider == "the-co-operative-bank":
                    printed_balance = "£"+money(abs(row["runningBalancePence"]))+("-" if row["runningBalancePence"] < 0 else "+")
                balance_printed = provider != "starling-bank" or row_no == len(rows)-1 or rows[row_no+1]["date"] != row["date"]
                printed_balances[(row["date"],row["moneyInPence"],row["moneyOutPence"])] = row["runningBalancePence"] if balance_printed else None
                if balance_printed: text(page, 0, y, printed_balance, 8, right=right)
                y += row_height
            cursor += n
            if provider != "monzo":
                text(page, desc, y, "BALANCE CARRIED FORWARD", 7)
                text(page, 0, y, money(rows[-1]["runningBalancePence"]), 8, right=right)
            text(page, left, h-32, f"Fictional account 0000{index+101:04} | GBP | Page {page_no+1} of {len(source)}", 7)
        watermark(page)
    output.set_metadata({"title": f"SYNTHETIC TEST DOCUMENT - {provider} - 2026/27", "author": "Quibo internal test fixtures"})
    pdf = folder / "inputs/bank.pdf"
    output.save(pdf, garbage=4, deflate=True, no_new_id=True)
    sha = hashlib.sha256(pdf.read_bytes()).hexdigest()
    assertions = []
    def assertion(path, expected, operator="eq"):
        assertions.append(dict(path=path, operator=operator, expected=expected,
                               sourcePath="expected.json#/source_ground_truth"))
    assertion("/runStatus", "completed")
    assertion("/documents/0/outcome", "reconciled")
    for key in ["periodStart", "periodEnd", "openingBalancePence", "closingBalancePence"]:
        assertion("/documents/0/parsed/"+key, truth[key])
    assertion("/documents/0/transactionCount", len(display))
    for tx in truth["transactions"]:
        amount = tx["moneyInPence"] or -tx["moneyOutPence"]
        normalized = re.sub(r" ref \d+", "", tx["description"].lower())
        key = f"{sha}|{tx['date']}|{amount}|{normalized}|1"
        for field in ["date", "moneyInPence", "moneyOutPence"]:
            assertion("/transactionsByKey/"+key+"/"+field, tx[field])
        assertion("/transactionsByKey/"+key+"/runningBalancePence", printed_balances[(tx["date"],tx["moneyInPence"],tx["moneyOutPence"])])
    for merchant, _, outgoing, category in MERCHANTS:
        if outgoing:
            base = "/proposalsByMerchant/"+merchant.lower()
            assertion(base+"/outcome", "personal" if category == "personal" else "proposed")
            if category != "personal": assertion(base+"/category", category)
    assertion("/proposalCount", 7)
    dump(folder/"assertions.json", dict(executor="live", runModel=True,
         documentTypes={"inputs/bank.pdf":"bank"}, assertions=assertions))
    dump(folder/"expected.json", dict(scenario_id=f"{GROUP}/{provider}",
         source_ground_truth=truth, acceptable_output={"nonemptyCategorization":True},
         pipeline_status="completed", customer_confirmation_required=True,
         never_reach_tax_claim="Proposals are not confirmed claims", input_files=["inputs/bank.pdf"],
         result_type="golden_parser_expectation"))
    dump(folder/"layout.json", dict(sourceSha256=hashlib.sha256(original.read_bytes()).hexdigest(),
         sourcePages=len(source), transactionPages=[x+1 for x in pages], rowsPerPage=counts,
         profile=profile, reverseOrder=provider=="monzo", logoCrop=LOGOS[provider],
         deviations=["All original text/images removed; reviewed brand crop and vector decoration retained",
                     "Headers and transaction tables reconstructed at source-aligned coordinates",
                     "Fictional GBP ledger replaces missing, inconsistent or foreign-currency content",
                     "Information pages replaced with internal synthetic-document information"]))
    (folder/"README.md").write_text(f"# {provider}: synthetic 2026/27 GBP layout\n\nInternal test only. {MARK}.\n\n{len(source)} pages; {len(display)} posted rows; all fictional. Source facts: inputs/source.json. Layout provenance and deviations: layout.json. Historical source remains unchanged under 10-uk-bank-statements.\n\nExpected: successful parsing, reconciliation and seven merchant proposals, including two personal-spend exclusions. No tax liability or confirmed claim is asserted. Bank name identifies this specimen layout only.\n")
    return dict(id=f"{GROUP}/{provider}", path=f"{GROUP}/{provider}",
                title=f"Current synthetic GBP {provider}", tax_year="2026/27", result_type="golden_parser_expectation")


if __name__ == "__main__":
    descriptors = [build(provider, index) for index, provider in enumerate(PROFILES)]
    manifest_path = ROOT / "00-manifest/scenarios.json"
    manifest = json.loads(manifest_path.read_text())
    manifest["scenarios"] = [s for s in manifest["scenarios"] if not s["id"].startswith(GROUP+"/")] + descriptors
    manifest["corpus_version"] = "2.4.0"
    dump(manifest_path, manifest)
    inventory_path = ROOT / "00-manifest/hashes.json"
    inventory = json.loads(inventory_path.read_text())
    inventory["corpus_version"] = manifest["corpus_version"]
    for path in [manifest_path, ROOT/"README.md", *sorted((ROOT/GROUP).rglob("*"))]:
        if path.is_file():
            data = path.read_bytes()
            inventory["files"][str(path.relative_to(ROOT))] = dict(sha256=hashlib.sha256(data).hexdigest(), sizeBytes=len(data))
    dump(inventory_path, inventory)
    print(f"Generated {len(descriptors)} current-year fixtures")
