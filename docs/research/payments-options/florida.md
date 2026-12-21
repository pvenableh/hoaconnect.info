# Florida rules bearing on HOA Connect payments (Ch. 718 and Ch. 720)

Researched 2026-12-20. Product research, not legal advice.

**Method and confidence.** Statute text was read from the 2026 Florida Statutes on leg.state.fl.us (Online Sunshine) through a page-reading tool that returns summaries with short quotes. Short quoted phrases are from the statute. Longer passages are paraphrased. Subsection letters came from the tool and should be checked against the page before anyone cites them in customer-facing copy. Anything not seen in the statute text is marked **UNVERIFIED**. The statute history lines list 2024-2026 session laws (ch. 2024-244, 2025-175, 2026-14 for 718; ch. 2024-202, 2024-221, 2025-6, 2026-14 for 720) but do not say which subsection each changed. I did not map HB 1021, HB 1203 and HB 913 to subsections one by one (**UNVERIFIED** mapping). The 2026 session: no change to payment, commingling, reserve or ledger rules was found. HB 797 (rewrite of Ch. 617) and HB 803 (720.3035 architectural review) took effect July 1, 2026 per secondary sources. HB 657 (HOA dissolution) reportedly died. Chapter 2026-14 is cited in the history lines of 718.111, 718.112 and 720.303 and I could not identify it (**UNVERIFIED**).

Base URLs (statute pages):
- 718.111: http://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0718/Sections/0718.111.html
- 718.112: .../0718/Sections/0718.112.html
- 718.116: .../0718/Sections/0718.116.html
- 720.303: http://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0720/Sections/0720.303.html
- 720.3085: .../0720/Sections/0720.3085.html
- 720.30851: .../0720/Sections/0720.30851.html
- 720.308: .../0720/Sections/0720.308.html
- 468.4334, 468.4335, 468.436: http://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0400-0499/0468/Sections/0468.4334.html (same pattern)
- 501.0117: http://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0500-0599/0501/Sections/0501.0117.html
- Rule 61E14-2.001: https://www.law.cornell.edu/regulations/florida/Fla-Admin-Code-Ann-R-61E14-2-001
- 2026 session summary: https://www.floridacondohoalawblog.com/community-update-july-2026/

---

## 1. Commingling and holding funds

### Chapter 718
- **718.111(14).** "All funds collected by an association shall be maintained separately in the association's name." The accounts must be in the association's name.
- Reserve funds may be commingled with operating funds **"for investment purposes only"**. The two must still be accounted for separately, and the commingled account may never fall below the amount identified as reserve funds. So separate bank accounts are **not required** for reserves, but separate accounting is.
- A multicondominium association may commingle operating funds of its condominiums with each other, and reserve funds with each other. It may also mix operating and reserve funds for investment only.
- Managers: a manager or business entity licensed or registered under 468.432, or an association agent, employee, officer or director, may not commingle association funds with personal funds. The text as read also bars mixing with the funds of any other condominium or community association (cross-reference to 468.431). **Confirm the exact wording of this sentence on the statute page** (**UNVERIFIED** wording; the tool's reading was consistent across two fetches).
- 468.4334(1)(a): a manager acts as the association's agent and must "account for all association funds" and may not charge unreasonable fees. This section does not mention commingling.
- Rule 61E14-2.001(2)(b): a licensee may "only deposit or disburse funds" received for an association for the specific purpose the board, contract or governing documents designate. The rule has no trust-account text.

### Chapter 720
- **720.303(8)** (as read): (a) developer-held association funds must be kept separately in the association's name, and reserve and operating funds must not be commingled **before turnover**, except that reserves may be jointly invested if accounted for separately; (b) a developer may not commingle association funds with its own; (c) no use of association funds by a developer for its own defense; (d) member deposits are kept separate and not commingled with other association funds.
- So 720 has **no general rule** found that operating and reserve funds sit in separate accounts after turnover, and **no 720 text found** that bars a manager from pooling funds of several associations. 468.4334 and Rule 61E14-2.001 apply to managers of HOAs and condos alike. (**UNVERIFIED** that nothing else in 720 or 468.431 covers this.)

**Product design implication.** Default to one bank account per fund per association, in the association's name. Allow a shared investment account only as an explicit "reserve + operating investment" option for condos with a ledger that shows the reserve minimum. Never pool across associations.

## 2. Reserves

### Chapter 718
- **718.112(2)(f)** covers the budget, reserves and use of reserve funds. Reserves are computed from remaining useful life and replacement cost. Items over $25,000 (inflation-adjusted; Division posts the figure by Feb 1, 2026 and annually) need reserves, with no-reserve exceptions for no ascertainable life or more than 25 years of remaining life.
- (f)2.b: a unit-owner-controlled association may, by majority of total voting interests, provide no reserves or less than required. For budgets adopted on or after Dec 31, 2024, an association that must have a structural integrity reserve study (SIRS) **cannot waive or reduce** reserves for the 718.112(2)(g) SIRS items.
- (f)2.c.(I): SIRS-item reserves may be funded by regular assessments, special assessments, lines of credit or loans. Special assessments, lines of credit and loans need a **majority vote of total voting interests**.
- (f)2.c.(II): a unit-owner-controlled association that must have a SIRS may obtain a line of credit or loan for milestone inspection or SIRS capital expenses. It must cover cumulative waived or unfunded reserve amounts, be immediately available to the board without further member vote, and be disclosed in the annual financial statement and to prospective purchasers. (f)2.c.(III): not for developer-controlled or recent-turnover associations.
- (f)2.d: after a natural emergency making the building uninhabitable, the board may pause or reduce contributions; they must resume once habitable. (f)2.e: for budgets adopted on or before Dec 31, 2028, after a milestone inspection, a majority of total voting interests may pause or reduce contributions for up to two consecutive budgets to fund recommended repairs.
- (f)3: reserve funds and interest "shall remain" in reserve accounts and be used only for authorized purposes unless a majority of total voting interests approves another use in advance. For budgets adopted on or after Dec 31, 2024, SIRS-required associations may use reserves **only** for replacement or deferred maintenance of the SIRS components.
- (f)4: reserve accounts may be pooled, but SIRS components may be pooled only with other SIRS components, and pooled funds must meet or exceed projected expenses under the latest SIRS.
- (f)5: only voting interests of units assessed for the affected reserves vote on waiver or other use, and the proxy needs a capitalized warning (opens "WAIVING OF RESERVES, IN WHOLE OR IN PART, OR ALLOWING ALTERNATIVE USES OF EXISTING RESERVES MAY RESULT...").
- Investment: no specific investment-instrument rule was found in the text read (**UNVERIFIED**; check 718.111(14) and any DBPR rule).
- **Borrowing from reserves** (an internal loan between funds): no text found that permits or forbids it in the sense of an inter-fund loan. The statute speaks only of other uses of reserves needing a majority vote (and, for SIRS items, being barred for non-SIRS uses). Read literally, moving SIRS reserve money to operating, even as a loan, is a use for another purpose. **Counsel question.**

### Chapter 720
- **720.303(6)(d):** reserve accounts are provided for by affirmative approval of a majority of total voting interests. (6)(f): after reserves exist, a majority of members present at a quorate meeting may waive or reduce them for one budget year (as summarized).
- **720.303(6)(h):** "Reserve funds and any interest accruing thereon shall remain in the reserve account or accounts" and "shall be used only for authorized reserve expenditures unless their use for other purposes is approved in advance by a majority vote" at a meeting with a quorum. Before turnover the developer-controlled association may not vote to use reserves for other purposes.
- 720.303(6)(c): each financial report must carry a conspicuous statement on whether reserves are fully funded or limited.
- No loan, line-of-credit or reserve-borrowing text found in 720.303(6) or (8). No SIRS in 720.
- **Product design implication.** A transfer or loan out of a reserve fund must require a recorded approval reference (vote date and result) before posting. For condos with a SIRS, tag SIRS-item reserve funds and block other-use transfers or require counsel override. Posting a loan between funds should show the repayment schedule.

## 3. Application of payments, late fees, interest

### Chapter 718 — 718.116(3)
- Interest runs from the due date at the declaration's rate (not above the legal maximum); if none, **18% per year**.
- Late fee, if the declaration or bylaws allow it: "up to the greater of $25 or 5 percent of each delinquent installment."
- Order of application: **first interest, then administrative late fee, then collection costs and reasonable attorney fees, then the delinquent assessment** ("Any payment received by an association must be applied first to any interest accrued by the association").
- The order applies notwithstanding 673.3111 (restrictive endorsements), accord and satisfaction, or any instruction accompanying the payment. So an owner cannot designate "apply to dues" or "apply to special assessment."
- The statute does not say which assessment (regular vs special) a payment hits **within** the last bucket (**UNVERIFIED**; usually the declaration or oldest-first).

### Chapter 720 — 720.3085(3)
- (3): interest from the due date, 18% simple if no rate is stated; **"compound interest may not accrue on assessments."**
- (3)(a): late fee not to exceed the greater of $25 or 5% (if governing documents allow).
- (3)(b): same order: interest, late fee, costs and attorney fees, assessment; applies notwithstanding any restrictive endorsement, designation or instruction.
- (3)(c): invoices and statements by first-class mail or by e-mail on record; changing the delivery method needs 30 days written notice and the owner must affirmatively acknowledge it.
- (3)(d): no attorney fees for a past-due assessment without first sending a written notice of late assessment giving the owner a chance to pay without those fees.
- 720.3085(4)-(5): pre-lien demand and 45-day periods before lien filing or foreclosure.

**Product design implication.** The waterfall must be the default and **not editable** per payment; owner or admin "apply to" instructions must not override it. Compute interest simple, never compound, for 720 (and treat as simple for 718 unless the declaration says otherwise; **UNVERIFIED** for 718). Cap the late fee field at max($25, 5%) per installment. Require e-mail delivery acknowledgement capture for 720 owners moved to e-statements.

## 4. Special assessments

### Chapter 718
- **718.116(10):** the specific purpose or purposes of any special assessment must be stated in a **written notice sent or delivered to each unit owner**. "The funds collected pursuant to a special assessment shall be used only for the specific purpose or purposes" stated. After the purpose is complete, excess is **common surplus**, which the board may return to owners or credit toward future assessments.
- Associated notice-of-meeting rules (718.112(2)(c)) were not fetched (**UNVERIFIED**; typically 14 days' notice, with purpose stated).
- Reserve funding by special assessment needs a majority vote of total voting interests (718.112(2)(f)2.c.(I)).
- Segregation is **not mandated** by statute, but "used only for the specific purpose" makes a dedicated fund and ledger the safe default.

### Chapter 720
- No stand-alone notice-and-purpose-use rule in 720.3085; 720.308(1)(a) says assessments, including special assessments, must be in the member's proportional share.
- **720.303(2)(c):** an assessment may not be levied at a board meeting unless the notice includes a statement that assessments will be considered and their nature, given **not less than 14 days** before the meeting.
- No statutory rule that special-assessment money be used only for the stated purpose was found in 720 (**UNVERIFIED**; governing documents may say so). 720.308(4)(b)/(6) says assessment portions budgeted for designated capital contributions are not to be used for operating expenses.
- **Product design implication.** On creating a special assessment: require purpose text, notice date and method, and a destination fund. For 718, warn when a transfer out of that fund is not for the stated purpose, and add a "surplus resolution" step (return or credit) when closing the fund. For 720, collect the meeting notice date and a 14-day check.

## 5. Payment methods and fees

- **718 and 720:** no statute found that requires associations to accept online or electronic payment, and none that regulates ACH or card convenience fees specifically (the 718.116 and 720.3085 text contains none). The only receipt rule seen is 718.116(11): the association must give a tenant written receipts on request when rent is being paid to the association. 720.3085(3)(c) governs delivery of invoices and statements, not payments.
- **Who may collect:** no statutory limit on who may physically collect, except managers fall under 468.4334 and Rule 61E14-2.001(2)(b) (deposit only for the board's designated purposes). Funds must land in an association-named account (718.111(14)).
- **Surcharges, 501.0117:** the statute still reads as a misdemeanor-backed ban on a seller adding a surcharge for paying by credit card, with an exception for state or federal tariffs and a carve-out for cash discounts. The Eleventh Circuit held it unconstitutional as applied to speech in *Dana's Railroad Supply v. Attorney General*, No. 14-14426 (11th Cir. Nov. 4, 2015), https://law.justia.com/cases/federal/appellate-courts/ca11/14-14426/14-14426-2015-11-04.html. Secondary sources say merchants may surcharge with disclosure. Whether assessments are a "sale" is **UNVERIFIED**. Card-network surcharge rules (cap, no debit) are not Florida law and I did not verify them.
- **Product design implication.** Offer free ACH and Zelle and check; treat card fees as an admin setting off by default; if on, show the fee before the owner confirms, label it as a processing fee, and keep it out of the assessment ledger as a separate non-assessment receipt (so it is not applied through the waterfall). Do not let a fee reduce the assessment credited.

## 6. Records and reporting

### Chapter 718
- **718.111(12)(a)11:** accounting records for the association and separate records for each condominium it operates: itemized receipts and expenditures, bank statements, ledgers, supporting invoices; **a current account and a monthly, bimonthly or quarterly statement of the account for each unit**, showing owner name, due date and amount of each assessment, amount paid, and balance due. SIRS kept at least 15 years; bids at least 1 year.
- (12)(b): permanent for items 1-6; other records at least **7 years**, kept in Florida; made available within **10 working days** of written request. (12)(c): failure creates a rebuttable presumption of willful noncompliance.
- (12)(g): condominium associations managing **25 or more units** (not timeshare) must post required documents on a website or downloadable app within 30 days of creation or receipt, with a protected section for owners and employees only; usernames on written request; redact restricted information.
- **718.111(13):** financial report within 90 days of fiscal year-end, delivered to owners within 21 days after completion and no later than 180 days after year-end. Tiers by total annual revenue: under $150,000 cash receipts and expenditures; $150,000 to under $300,000 compiled; $300,000 to under $500,000 reviewed; $500,000 or more audited. Association may move up on its own; a majority of all voting interests may move down but not in consecutive years.
- **718.116(8) estoppel:** issued within **10 business days** of a written or electronic request; delivered by hand, mail or e-mail; website must name a contact. Effective 30 days (hand/electronic) or 35 days (mail). Fee cap **$250** (no delinquency), **$150** additional-fee cap language when a delinquency is owed (as read; see question), **$100** extra for delivery within 3 business days. No fee if late. Fee set by board resolution or written contract; the statute lists required contents (assessment amount and frequency, paid-through date, next installment, itemized amounts owed and amounts scheduled to come due, other fees, insurance contacts, other associations). Fees are CPI-adjusted every 5 years by DBPR (the same adjustment language appears in the 720 section; not confirmed for 718).

### Chapter 720
- **720.303(4)(a)10:** accounting records kept "according to good accounting practices"; itemized, detailed records of all receipts and expenditures; **a current account and periodic statement for each member** (name and address, due date and amount of each charge, date and amount of each payment, balance due). Retention at least **7 years** (voting papers 1 year). Inspection within **10 business days** of written request (720.303(5)).
- **720.303(4)(b):** by Jan 1, 2025, an association with **100 or more parcels** must post required documents on its website (or app); protected section for owners; username on request; redaction; (4)(c) written retention rules posted.
- **720.303(7):** report within 90 days after year-end; same revenue tiers ($150,000 / $300,000 / $500,000); a tool reading mentioned a separate audited requirement at 1,000 parcels (**UNVERIFIED**; check 720.303(7) directly). (7)(c) owners may petition for a higher level; (7)(d) members may approve a lower level, not for consecutive years.
- **720.30851 estoppel:** 10 business days; delivery by hand, mail or e-mail; effective 30 or 35 days; fee caps: **$250** base (no delinquency), **$100** extra if expedited within 3 business days, **$150** when a delinquency is owed (as read); multi-parcel caps ($750 up to 25 parcels, $1,000 for 26-50, $1,500 for 51-100, $2,500 over 100); no fee if late; refundable if closing fails; fees set by board resolution or written contract; CPI-adjusted every 5 years by DBPR; required contents list in (1).
- **Product design implication.** The per-unit ledger must record payer-visible fields: due date, amount, date and amount paid, balance. Keep ledger and bank records at least 7 years (permanent for 718 items 1-6). Estoppel generator: 10-business-day clock with a countdown and a "no fee if late" flag, fee cap fields, delinquent vs not, expedited, itemized "owed now" and "coming due in the effective period," and 30/35-day expiry. Statement frequency setting for 718: monthly, bimonthly, quarterly. A report-tier selector keyed to annual revenue with a vote-down flag. Website posting readiness flag by unit and parcel count (25 and 100).

## 7. Who owns the accounting system and records

### Chapter 718
- 718.111(12)(a): the **association** "shall maintain" the official records, including accounting records. 718.111(12)(f): an outgoing board or committee member must relinquish all official records and property to the incoming board within 5 days after the election, with a civil penalty for willful failure.
- **468.4334(4)** (as read): a manager or firm must return all official records in its possession to the association **within 20 business days** after termination or after a written request, whichever is first; it may keep records needed for an ending financial statement for up to 20 business days; late return is a rebuttable presumption of willful noncompliance, with license suspension and a civil penalty of $1,000 per day for up to 10 business days. Notice of termination by certified mail return receipt requested or as the contract provides.
- **Rule 61E14-2.001(3)(a)** (as read): a licensee may not withhold original books, records, accounts, funds or other property of an association when delivery is requested; the rule text refers to **10 business days** after termination and up to 20 days to complete an ending statement. This **conflicts in number** with the 20-business-day statute. **UNVERIFIED** which governs; plan for the shorter.
- Rule 61E14-2.001(2)(g): copies of records in the medium requested if kept in that medium. 468.4335: conflict-of-interest disclosure by managers and firms, board approval by two-thirds of directors present for non-management contracts. 468.436(2): discipline grounds include gross misconduct, violating 718-720 while managing, and undisclosed financial interests; fines up to $5,000 per count.

### Chapter 720
- 720.303(4)-(5): the association keeps the official records for 7 years; owner access within 10 business days; knowing destruction to harm the association or members is a first-degree misdemeanor (720.303(5)(e)).
- The 468.4334 and Rule 61E14 return-of-records rules apply to managers of HOAs and condominiums alike.
- No statute found that says the association must own the accounting software license. The statutes put the **records** with the association; they do not address software accounts (**UNVERIFIED**).
- **Product design implication.** The association should be the account owner in HOA Connect and in QuickBooks Online (the QBO company file in the association's name; the manager or firm a delegated user). A "records export and handoff" action on manager termination (full ledger, bank statements, invoices, estoppels, minutes as files) with a countdown and log of when the export was delivered. A multi-association manager login must show each association's data separately with no cross-association bank links or pooled deposits.

---

## Questions for Florida counsel

1. 718.111(14): confirm the exact current wording on managers and firms commingling association funds with funds of another association. Does 720 have the equivalent anywhere (720.303(8) as read is developer-only)?
2. May a multi-association manager run a **single trust or clearing account** for incoming Zelle or ACH that sweeps to each association's own account within a stated number of days, or must each association have its own receiving account and Zelle/ACH profile from the first dollar?
3. Is an inter-fund **loan** from a reserve account to operating (or the reverse) allowed without the majority vote in 718.112(2)(f)3 / 720.303(6)(h), and for SIRS reserves is it barred outright? What documentation should HOA Connect require before posting?
4. Does a payment designated to a special assessment fund (owner instruction, or the declaration's order) survive the statutory waterfall in 718.116(3) and 720.3085(3)(b)? How should payments be allocated within the "assessment" bucket among regular, special and reserve assessments?
5. Is simple interest the only permitted accrual under 718 (as stated expressly for 720)?
6. Are excess special-assessment funds in a 720 community subject to a "stated purpose only" rule through governing documents or case law, since 720 has no text equal to 718.116(10)?
7. Convenience fees or surcharges on card, ACH and Zelle payments of assessments: does 501.0117 apply to assessments, is it enforceable after *Dana's Railroad*, and may the association pass processing fees to owners if the declaration is silent? Must the fee be excluded from the lien and the waterfall?
8. Which 468.4334(4) return-of-records period governs: 20 business days (statute) or 10 business days (Rule 61E14-2.001(3)(a))? Are electronic accounting systems "records within its possession"?
9. Who must hold the QuickBooks Online subscription and file so that it counts as an association-owned record, and is a manager-owned QBO company with association-only classes acceptable?
10. Estoppel: confirm the delinquent-fee wording ("additional fee may not exceed $150") in 718.116(8) and 720.30851(6), the multi-parcel caps in 718, and the CPI adjustment amounts now in force.
11. 720.303(7): is there a separate audited-statement requirement at 1,000 parcels, and what do the 2024 (HB 1203), 2025 (HB 913) and chapter 2026-14 amendments change for payment, ledger and records features?
12. Is a mobile app that lets owners see their ledger enough to satisfy the 718.111(12)(g) and 720.303(4)(b) website or app rule, and what must the protected area contain?
13. Does the 720.3085(3)(c) acknowledgement rule apply when an owner opts into e-mail statements inside the app, and what record of the acknowledgement must be kept?
