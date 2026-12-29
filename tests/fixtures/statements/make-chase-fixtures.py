#!/usr/bin/env python3
"""Make the Chase layout fixtures (docs/spec-bank-history-import.md §1).

    python3 tests/fixtures/statements/make-chase-fixtures.py tests/fixtures/statements

Every name, amount and number here is made up. Chase's export is newest first,
amounts signed with no `$` or thousands commas, and every data row ends with one
extra comma (one more cell than the header). A pending row has a blank balance.
"""
import datetime
import sys

out = sys.argv[1]
D = datetime.date
HEADER = "Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #"
TXN = [20000000001]


def txn():
    n = TXN[0]
    TXN[0] += 1
    return n


def row(day, description, cents, kind, slip="", pending=False):
    details = "DSLIP" if slip else ("CREDIT" if cents > 0 else "DEBIT")
    return {"date": day, "description": description, "cents": cents, "type": kind, "slip": slip, "details": details, "pending": pending}


def ach(company, entry, day, ident):
    return (f"ORIG CO NAME:{company:<22} ORIG ID:9000000001 DESC DATE:{day:%y%m%d} CO ENTRY DESCR:{entry:<10} SEC:CCD    "
            f"TRACE#:02100002{ident:07d} EED:{day:%y%m%d}   IND ID:{ident:012d}             IND NAME:SAMPLE CONDO ASSN TRN: {ident:010d}TC")


one, two, three = [], [], []


def transfer(src, dst, day, cents, spaces=1):
    """Both sides of one transfer between two of the community's accounts."""
    n = txn()
    ids = {id(one): ("CHK", "1111"), id(two): ("MMA", "2222"), id(three): ("MMA", "3333")}
    s_kind, s_last = ids[id(src)]
    d_kind, d_last = ids[id(dst)]
    gap = " " * spaces
    src.append(row(day, f"Online Transfer to{gap}{d_kind} ...{d_last} transaction#: {n} {day:%m/%d}", -cents, "ACCT_XFER"))
    dst.append(row(day, f"Online Transfer from{gap}{s_kind} ...{s_last} transaction#: {n}", cents, "ACCT_XFER"))


# ── Operating ••1111 ─────────────────────────────────────────────────────────
# The last two days of 2024: eight rows.
for i, (day, text, cents, kind) in enumerate([
    (D(2024, 12, 30), "Zelle payment from TESSA MOORHEN 20000000901", 45000, "QUICKPAY_CREDIT"),
    (D(2024, 12, 30), "Zelle payment from OTTO VANCLEAVE 20000000902", 45000, "QUICKPAY_CREDIT"),
    (D(2024, 12, 30), ach("HARBORVIEW HAULING", "BILL PAY", D(2024, 12, 30), 1), -21500, "ACH_DEBIT"),
    (D(2024, 12, 30), "MONTHLY SERVICE FEE", -1500, "FEE_TRANSACTION"),
    (D(2024, 12, 31), "Zelle payment from PILAR QUENBY 20000000903", 52000, "QUICKPAY_CREDIT"),
    (D(2024, 12, 31), "Online Payment 20000000904 To Sample Locksmith 12/31", -8500, "BILLPAY"),
    (D(2024, 12, 31), ach("BAYSIDE POWER CO", "UTIL PMT", D(2024, 12, 31), 2), -31275, "ACH_DEBIT"),
    (D(2024, 12, 31), ach("HARBORVIEW HAULING", "BILL PAY", D(2024, 12, 31), 3), -9800, "ACH_DEBIT"),
]):
    one.append(row(day, text, cents, kind))

# Zelle from six people. The last is on no home.
PEOPLE = [("TESSA MOORHEN", 45000), ("OTTO VANCLEAVE", 45000), ("PILAR QUENBY", 52000), ("HOLLIS ABERNAY", 38000),
          ("NOOR FAIRBANK", 61000), ("BRAM KESSELRING", 45000)]
for m in range(1, 13):
    for i, (name, cents) in enumerate(PEOPLE):
        one.append(row(D(2025, m, 2 + i * 2), f"Zelle payment from {name} {20000001000 + m * 10 + i}", cents, "QUICKPAY_CREDIT"))
    one.append(row(D(2025, m, 14), ach("BAYSIDE POWER CO", "UTIL PMT", D(2025, m, 14), 100 + m), -(30000 + m * 137), "ACH_DEBIT"))
    one.append(row(D(2025, m, 27), "MONTHLY SERVICE FEE", -1500, "FEE_TRANSACTION"))
    one.append(row(D(2025, m, 20), f"Online Payment {20000000700 + m} To Sample Locksmith {m:02d}/20", -(12000 + m * 25), "BILLPAY"))

# 44 rows of one waste company, the first with a description over 300 characters.
start = D(2025, 1, 3)
for i in range(44):
    day = start + datetime.timedelta(days=i * 8)
    text = ach("HARBORVIEW HAULING", "BILL PAY", day, 200 + i)
    if i == 0:
        text += " ADDENDA:" + " REF 000000000000000" * 6
    one.append(row(day, text, -(8000 + (i % 4) * 100), "ACH_DEBIT"))

# Five deposits with no name.
for i, cents in enumerate([135000, 90000, 45000, 228000, 52000]):
    one.append(row(D(2025, 2 + i * 2, 11), "REMOTE ONLINE DEPOSIT #          1", cents, "CHECK_DEPOSIT", slip=str(1041 + i)))

one.append(row(D(2025, 8, 21), "Credit Return: Online Payment 20000000708 To Sample Locksmith", 12200, "MISC_CREDIT"))

# Transfers out to the other two, and one back.
for m in range(1, 13):
    transfer(one, two, D(2025, m, 5), 100000, spaces=2 if m % 3 == 0 else 1)
    transfer(one, three, D(2025, m, 6), 50000, spaces=2 if m % 4 == 0 else 1)
# Same day, same amount as March's: only the transaction number tells them apart.
transfer(one, two, D(2025, 3, 5), 100000)
transfer(two, one, D(2025, 9, 18), 75000)

# Still pending at the bank.
one.append(row(D(2025, 12, 31), "Zelle payment from TESSA MOORHEN 20000001999", 45000, "QUICKPAY_CREDIT", pending=True))
one.append(row(D(2025, 12, 31), ach("BAYSIDE POWER CO", "UTIL PMT", D(2025, 12, 31), 999), -29900, "ACH_DEBIT", pending=True))

# ── Special assessment ••2222 ────────────────────────────────────────────────
for m, day, cents in [(4, 8, 120000), (10, 9, 80000)]:
    two.append(row(D(2025, m, day), f"Online Transfer from CHK ...4444 transaction#: {txn()}", cents, "ACCT_XFER"))
for m in range(1, 13):
    two.append(row(D(2025, m, 28), "INTEREST PAYMENT", 1200 + m * 3, "MISC_CREDIT"))
two.append(row(D(2025, 6, 17), "DOMESTIC OUTGOING WIRE FEE", -3500, "FEE_TRANSACTION"))

# ── Reserve ••3333 ───────────────────────────────────────────────────────────
for m in range(1, 13):
    three.append(row(D(2025, m, 28), "INTEREST PAYMENT", 410 + m, "MISC_CREDIT"))


def money(c):
    return f"{'-' if c < 0 else ''}{abs(c) // 100}.{abs(c) % 100:02d}"


def quote(s):
    return '"' + s.replace('"', '""') + '"' if any(ch in s for ch in ',"') else s


def oldest_first(rows):
    # Pending rows last, so the running balance follows everything else.
    return sorted(rows, key=lambda r: (r["pending"], r["date"]))


def balanced(rows, opening):
    bal = opening
    result = []
    for r in oldest_first(rows):
        bal += r["cents"]
        result.append((r, None if r["pending"] else bal))
    return result


def write_csv(name, rows, opening):
    with open(f"{out}/{name}", "w", newline="") as f:
        f.write(HEADER + "\r\n")
        for r, bal in reversed(balanced(rows, opening)):
            f.write(f"{r['details']},{r['date']:%m/%d/%Y},{quote(r['description'])},{money(r['cents'])},{r['type']},"
                    f"{'' if bal is None else money(bal)},{r['slip']},\r\n")


def write_qbo(name, rows, opening, last4):
    ordered = balanced(rows, opening)
    closing = ordered[-1][1]
    first, last = ordered[0][0]["date"], ordered[-1][0]["date"]
    lines = ["OFXHEADER:100", "DATA:OFXSGML", "VERSION:102", "SECURITY:NONE", "ENCODING:USASCII", "CHARSET:1252",
             "COMPRESSION:NONE", "OLDFILEUID:NONE", "NEWFILEUID:NONE", "", "<OFX>", "<BANKMSGSRSV1>", "<STMTTRNRS>", "<STMTRS>",
             "<CURDEF>USD", "<BANKACCTFROM>", "<BANKID>000000000", f"<ACCTID>00000000{last4}", "<ACCTTYPE>MONEYMRKT", "</BANKACCTFROM>",
             "<BANKTRANLIST>", f"<DTSTART>{first:%Y%m%d}", f"<DTEND>{last:%Y%m%d}"]
    for i, (r, _) in enumerate(ordered):
        trn = "XFER" if r["type"] == "ACCT_XFER" else ("INT" if "INTEREST" in r["description"] else ("CREDIT" if r["cents"] > 0 else "DEBIT"))
        lines += ["<STMTTRN>", f"<TRNTYPE>{trn}", f"<DTPOSTED>{r['date']:%Y%m%d}120000", f"<TRNAMT>{money(r['cents'])}",
                  f"<FITID>{r['date']:%Y%m%d}{i:04d}", f"<NAME>{r['description'][:32]}"]
        if r["description"][32:]:
            lines.append(f"<MEMO>{r['description'][32:]}")
        if r["slip"]:
            lines.append(f"<CHECKNUM>{r['slip']}")
        lines.append("</STMTTRN>")
    lines += ["</BANKTRANLIST>", "<LEDGERBAL>", f"<BALAMT>{money(closing)}", f"<DTASOF>{last:%Y%m%d}", "</LEDGERBAL>",
              "</STMTRS>", "</STMTTRNRS>", "</BANKMSGSRSV1>", "</OFX>"]
    with open(f"{out}/{name}", "w", newline="") as f:
        f.write("\r\n".join(lines) + "\r\n")


write_csv("Chase1111_Activity.csv", one, 2500000)
write_csv("Chase2222_Activity.csv", two, 4000000)
write_csv("Chase3333_Activity.csv", three, 1000000)
write_qbo("Chase3333_Activity.qbo", three, 1000000, "3333")
