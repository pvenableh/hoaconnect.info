# Fund ledger — questions for a CPA, a Florida attorney and a bookkeeping firm

Draft dated 2026-12-22, rules version 1. Full rules: docs/spec-fund-ledger.md, docs/spec-month-close.md.

## Posting table

| Rule | Event | Debit | Credit | Agree? |
|---|---|---|---|---|
| L1 | Dues fall due | 1100 Owners' receivable | 4000 Regular assessments | |
| L2 | Special assessment due | 1100 Owners' receivable | 4010 Special assessments | |
| L3 | Late fee, interest, fine, other | 1100 Owners' receivable | 4100–4300 by type | |
| L4 | Online payment settles | 1060 Stripe in transit; 5080 Bank fees | 1100 Owners' receivable; 4150 Fees paid by owners | |
| L5 | Check, cash recorded | 1050 Payments not yet deposited | 1100 Owners' receivable | |
| L6 | Deposit to bank | 1000 Cash (bank); 1200 in owning fund if cross-fund | 1050; 2200 Due to fund if cross-fund | |
| L7 | Zelle, ACH, wire lands in bank | 1000 Cash (bank) | 1100; 2200 if cross-fund | |
| L8 | Overpayment | 1000 Cash (bank) | 1100; 2100 Paid ahead | |
| L9 | Credit put on a charge | 2100 Paid ahead | 1100 | |
| L10 | Stripe payout reaches bank | 1000 Cash (bank) | 1060 Stripe in transit | |
| L11 | Refund | 1100; 4150 | 1060 Stripe in transit | |
| L12 | Payment bounces | 1100; 2200 if cross-fund | 1000 Cash (bank) | |
| L13 | Chargeback | 1150 Disputed payments; 5080 | 1060 Stripe in transit | |
| L14 | Credit memo to a household | 4900 Waivers and write-offs | 1100, or 2100 if held | |
| L15 | Charge waived or written off | 4900 Waivers and write-offs | 1100 | |
| L16 | Charge canceled after due | Reverses L1 (4000–4300) | 1100 | |
| L17 | Posted charge corrected | Reverses L1 | New L1 | |
| L18 | Expense paid | 5000–5110 by category | 1000 Cash (bank); 2200 if another fund's bank | |
| L19 | Paid expense voided, vendor refund | 1000 Cash (bank) | 5000–5110 | |
| L20 | Money moved between funds | 3100 (giving); 1000 (receiving) | 1000 (giving); 3100 (receiving) | |
| L21 | Fund's own money changes banks | 1000 new bank; 2200 | 1000 old bank; 1200 | |
| L22 | Loan between funds, repayment | Lender 1210; borrower 1000 | Lender 1000; borrower 2210 | |
| L23 | Unidentified money, later named | 1000; named: 2110 | 2110; named: 1100 | |
| L24 | Bank interest | 1000 Cash (bank) | 4200 Interest earned | |
| L25 | Other money in, not owner | 1000 Cash (bank) | 4300 Other income | |
| L26 | Bank fee or spending from feed | 5000–5110 | 1000 Cash (bank) | |
| L27 | Charges moved into payment plan | 1100 instalments | 1100 old charges; no income | |
| L28 | Opening entry | 1000 bank balances; 1100 open charges | 2100 owner credits; 3000 Fund balance | |
| L29 | Opening balance corrected later | Changed asset or liability | 3000 Fund balance | |
| L30 | Special assessment surplus closed out | 3200 Surplus returned | 1000 if paid back; 2100 if credited | |
| L31 | Payout fails or deposit voided | 1060 or 1050 | 1000 Cash (bank) | |
| L32 | Allocation corrected | 1100 old charge | 1100 new charge; 2200/1200 if cross-fund | |
| L33 | Adjusting entry (accountant) | Any account except 1000, 1050, 1060, 1100, 2100 | Offset; zero per fund | |
| L34 | Year-end closing | Income 4000–4300 to zero | 4900, expenses 5000–5110, 3100, 3200 to zero; 3000 takes the net | |
| L35 | Interest taken back from owner | 4900 Waivers and write-offs | 2100 Paid ahead | |
| L36 | Payment edited or reversed by hand | Reverses its L4, L5 or L7 | New entry if facts change | |

## Year-end pack

Files (spec-month-close §9): 00 cover; 01 statements; 02 trial balance; 03 ledger detail; 04 assessment roll; 05 owners' aging; 06 paid ahead; 07 bank checks; 08 bank statements; 09 transfers; 10 reserve schedule; 11 special assessments; 12 budget; 13 adjusting entries; 14 source documents; 15 journal; 16 books check.

Missing anything? \_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_

## For the CPA

- C1. Assessments earned on due date? Yes/No
- C2. Owner-paid processing fees income (4150), processor fees expense (5080), not netted? Yes/No
- C3. Waivers, credits, write-offs contra-income (4900), not bad debt? Yes/No
- C4. Fund transfers through fund balance (3100), not income or expense? Yes/No
- C5. Inter-fund loans kept apart from due to/from (1210/2210)? Yes/No
- C6. Expenses post when paid; you accrue unpaid bills by adjusting entry? Yes/No
- C7. Reserve assessments are reserve revenue; ASC 606 liability (2400) is your adjusting entry? Yes/No
- C8. A wrong opening balance found later is a prior-period adjustment to 3000? Yes/No
- C9. Special assessment surplus returned or credited is a distribution (3200)? Yes/No
- C10. Disputed payment is an asset (1150) until decided? Yes/No
- C11. Moving charges into a payment plan has no income effect? Yes/No
- C12. One reserve fund equals one reserve account for the 61B-22.006 schedule? Yes/No
- C13. Tier revenue includes special assessments and interest, less waivers? Yes/No
- C14. Cash report: paid-ahead money is a receipt on arrival; bank fees are administration? Yes/No
- C15. Balance sheet total column leaves out due to/from and inter-fund loans? Yes/No
- C16. Cash flow statement is total-only, indirect, cash = bank accounts? Yes/No
- C17. Chapter 720 at $150,000 and over gets the condominium accrual set? Yes/No
- C18. Your adjusting entries avoid bank, clearing, receivable and paid-ahead accounts? Yes/No
- C19. The §9 pack suits a compilation, review or audit of a small association? Yes/No
- O5. Must a Chapter 720 association at $150,000 or more report on the accrual basis? Yes/No

## For a Florida attorney

1. May reserves lend to operating, or the reverse, without the vote? Is a SIRS loan barred? (L22)
2. Do special assessments count toward "total annual revenues" for the tier? (C13)
3. In what order must payments apply within the assessment bucket: regular, special, reserve? (L5–L9)
4. May 720 special-assessment surplus go to any purpose, or only the stated one? (L30)
5. Is simple interest the only permitted accrual under 718? (L3)
6. May a 720 association pass card, ACH or Zelle fees to owners, outside the lien? (L4, L11)

## For a bookkeeping firm

1. Would you work from the HOA Connect ledger with a read-only seat and a monthly journal file, not QuickBooks?
2. Is the monthly bank check enough: differences only, two-person sign-off, then locked?
3. Which journal-file columns load into QuickBooks Online? (Draft: JournalNo, JournalDate, AccountName, Debits, Credits, Description, Name, Class.)
4. What else do you need each month?
