# Branded documents walk (BD.6), 2026-12-20

Every generated document from `docs/plan-branded-documents.md`, drawn for four scratch brands
and looked at as pictures. No live data and nothing sent: the brands are built in
`tests/walk/branded-documents.walk.test.ts`, with PNG logos made there.

One PNG per document per brand. A document with several pages has its pages side by side.

| Folder | Brand |
|---|---|
| `wide-logo/` | Wide logo (600 × 160), navy `#1F4E79`, a **long name** ("The Lenox Plaza Condominium Owners Association of Upper Manhattan") and a **long address** |
| `tall-logo-gold/` | Tall logo (160 × 300), **pale gold `#E8C872`** |
| `icon-only/` | Icon only (256 square), green `#2F7D4F` |
| `name-only/` | No logo or icon, red `#B42318`, short name |

| File | Document | Drawn by |
|---|---|---|
| `01-agenda.png` | Agenda (nested sample) | server, `renderMeetingPaperPdf` |
| `02-minutes.png` | Minutes, three pages, every callout | server |
| `03-launch-letter.png` | Launch letter: two homes, credit, pay block | server, `renderLaunchLetters` |
| `04-receipt-desk.png` | Receipt from the desk: one line, check | server, `renderMoneyPdf` |
| `05-receipt-pay-link.png` | Pay-link receipt: three lines over two homes, a fee, paid for someone else, credit | server |
| `06-statement-pay-block.png` | Statement, two funds, pay block, three pages | server |
| `07-statement-no-pay-block.png` | Statement, one fund, no pay block, two pages | server |
| `08-year-end-statement.png` | Year-end statement | server |
| `09-batch-statements.png` | Three statements in one PDF, numbered each on its own | server |
| `10-past-books-summary.png` | Past-books year summary | server |
| `11-opening-balances.png` | Opening balances | server |
| `12-browser-statement-pay-block.png` | Statement as the browser draws it (`drawReportDoc`), pay block | browser |
| `13-browser-statement-no-pay-block.png` | The same, no pay block | browser |
| `14-browser-financial-report.png` | Financial report | browser |
| `15-register.png` | Who-handles-what register, landscape | server, `renderRegisterPdf` |
| `16-signed-copy.png` | Signed copy | server, `renderSignedCopyPdf` |
| `emails/launch-email-*.html` | The launch email for each brand (logo inlined so it shows from a file) | `renderLaunchEmail` |
| `emails/agenda-email-*.html` | The agenda email, classic and themed, for comparison (from `meeting-paper-email.test.ts`'s dump) | |

To draw them again:

```bash
DRAW_DOCUMENTS=/tmp/walk pnpm vitest run tests/walk/branded-documents.walk.test.ts
```

then turn each PDF into PNGs (the walk used a short Swift script over PDFKit; `pdftoppm` works too).

## What the walk found, and fixed

1. **A long name lost its end.** The letterhead cut the name to two lines and dropped the rest
   ("…Condominium Owners", no "Association of Upper Manhattan"). It now steps down from 16 pt to 12 pt
   until the name fits in two lines, and only past that ends the second line with "...".
2. **A wide kind ran into the address.** "FINANCIAL REPORT" at the top right overlapped the address
   beside a logo. The letterhead now measures the kind and keeps the name and address clear of it.
3. **Kinds in mixed case.** "Signed Copy" and "Register" printed in mixed case at the top right; the
   letterhead now prints every kind in capitals. Footers and running heads keep the words ("· Statement").
4. **The browser statement and report did not match the server's.** Letterhead 14 pt higher, kind at
   the right instead of under the rule, money column headings and totals left-aligned (BD.3's note),
   no row rules, the statement's start note dropped, the address on the financial report, "STATEMENT"
   in capitals in the footer. Both now draw through one function, `core/shared/documents/money-doc.ts`
   (`drawMoneyDoc` + `finishMoneyDoc`), so `12-browser-statement-pay-block` and `06-statement-pay-block`
   are the same page. The financial report, a board paper, no longer shows the address.
5. **The register's table stopped short** of the right margin in landscape, and its section titles and
   rules were plain grey. The Job column now takes the rest of the width, titles are in the accent and
   rules in its tint, as on the other documents.

6. **Kind top right again, not repeated** (second pass, same day). The kind sits top right as plan §2
   says, unless a pay block is there or the kind would cut the community's name short beside it
   (`kindFits` in the letterhead; the wide-logo brand's long name is the case). Under the rule, it is
   left out when the title already says it ("Statement", "2026 Year-End Statement").
7. **Receipt.** The "Receipt number" row is gone (the title carries it), and no document leaves a gap
   where an empty subtitle would be.
8. **Launch email icon.** A community with an icon and no logo shows the icon beside its name in the
   email's header (`headerIcon`, the launch email only; the agenda email's header has no icon).

## Checked and right

- The letterhead is the same on every document (logo or icon or name, accent rule, kind).
- The kind never meets the name or the pay block (see 6 above).
- Running head on every later page; footer with "Page n of m" on every page; batch statements number
  each household on its own; "Made with HOA Connect" on each money document's last page only.
- Launch letter: the rule ends at about 124 pt with the long name and three address lines, above the
  #10 window (144 pt); the household's address sits in the window.
- Pale gold prints as a darker gold that reads on white, in every document.
- Register landscape: rule, footer and running head to the landscape edges.

## Left as they are

- A pale gold accent gives the email a dark button and band: the email palette's readable fallback, on purpose.
- Signed copy, register and the papers carry no "Made with HOA Connect" line: C1 keeps it to the money PDFs.
