import sys, random, datetime
random.seed(2025)
out = sys.argv[1]
rows = []
start = datetime.date(2025,1,1)
# a year: monthly Zelle lump payments from 10 homes, special assessment, landscaping, insurance, interest
names = ["ZELLE FROM SMITH J", "ZELLE FROM GARCIA M", "ZELLE FROM NGUYEN T", "ZELLE FROM PATEL R", "ZELLE FROM O'BRIEN K",
         "ZELLE FROM LEE, SUSAN", "ZELLE FROM \"BUD\" JONES", "ZELLE FROM KIM H", "ZELLE FROM ROSSI A", "ZELLE FROM DAVIS P"]
for m in range(1,13):
    for i,n in enumerate(names):
        d = datetime.date(2025,m, 1 + (i*3) % 27)
        amt = random.choice([150000, 180000, 330000, 60000])  # cents
        rows.append((d, amt, n))
    rows.append((datetime.date(2025,m,15), -random.randint(40000, 90000), "GREEN LAWN CO ACH DEBIT"))
    rows.append((datetime.date(2025,m,28), random.randint(100, 900), "INTEREST PAID"))
    if m in (3,9):
        rows.append((datetime.date(2025,m,20), -1250000, "STATE FARM INSURANCE"))
    # two same-day same-amount rows (must both import)
    if m == 6:
        rows.append((datetime.date(2025,6,10), 150000, "ZELLE FROM SMITH J"))
        rows.append((datetime.date(2025,6,10), 150000, "ZELLE FROM SMITH J"))
rows.sort(key=lambda r: r[0])
opening = 4321099
bal = opening
withbal = []
for d,a,n in rows:
    bal += a
    withbal.append((d,a,n,bal))
closing = bal
def money(c, paren=False):
    s = f"{abs(c)/100:,.2f}"
    if c < 0:
        return f"({s})" if paren else f"-{s}"
    return s
def q(s): return '"' + s.replace('"','""') + '"'
# signed, MM/DD/YYYY, newest first, $ and thousands, a trailing total line
with open(f"{out}/year-signed.csv","w") as f:
    f.write("Date,Description,Amount,Balance\r\n")
    for d,a,n,b in reversed(withbal):
        f.write(f"{d.strftime('%m/%d/%Y')},{q(n)},{q('$'+money(a)) if a>=0 else q('-$'+money(-a))},{q('$'+money(b))}\r\n")
    f.write(f",Total,{q(money(sum(a for _,a,_,_ in withbal)))},\r\n")
# debit/credit, YYYY-MM-DD, oldest first, (paren) not used: debit positive
with open(f"{out}/year-debit-credit.csv","w") as f:
    f.write("Posting Date,Memo,Debit,Credit,Running Balance\n")
    for d,a,n,b in withbal:
        f.write(f"{d.isoformat()},{q(n)},{q(money(-a)) if a<0 else ''},{q(money(a)) if a>0 else ''},{q(money(b,paren=True))}\n")
# OFX SGML 1.x
with open(f"{out}/year.ofx","w") as f:
    f.write("OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\nSECURITY:NONE\nENCODING:USASCII\nCHARSET:1252\nCOMPRESSION:NONE\nOLDFILEUID:NONE\nNEWFILEUID:NONE\n\n")
    f.write("<OFX>\n<BANKMSGSRSV1>\n<STMTTRNRS>\n<TRNUID>1\n<STMTRS>\n<CURDEF>USD\n<BANKACCTFROM>\n<BANKID>121000248\n<ACCTID>000123456789\n<ACCTTYPE>CHECKING\n</BANKACCTFROM>\n")
    f.write("<BANKTRANLIST>\n<DTSTART>20250101\n<DTEND>20251231\n")
    for i,(d,a,n,b) in enumerate(withbal):
        f.write(f"<STMTTRN>\n<TRNTYPE>{'CREDIT' if a>0 else 'DEBIT'}\n<DTPOSTED>{d.strftime('%Y%m%d')}120000.000[-5:EST]\n<TRNAMT>{a/100:.2f}\n<FITID>2025{i:05d}\n<NAME>{n.replace('&','&amp;')}\n</STMTTRN>\n")
    f.write(f"</BANKTRANLIST>\n<LEDGERBAL>\n<BALAMT>{closing/100:.2f}\n<DTASOF>20251231\n</LEDGERBAL>\n</STMTRS>\n</STMTTRNRS>\n</BANKMSGSRSV1>\n</OFX>\n")
print(len(withbal), opening, closing)
