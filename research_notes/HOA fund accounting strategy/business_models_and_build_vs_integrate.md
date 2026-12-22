# HOA software business models and build-versus-integrate for accounting

Research date: 21–22 December 2026. United States, Florida first.

Reading guide for the report writer:
- **[Confirmed]** = read in a primary source (statute, FCAR PDF, vendor's own page, press release).
- **[Vendor claim]** = stated by the vendor about itself, not independently verified.
- **[Secondary]** = from a review site, aggregator or search summary; the page itself was not opened. Treat as directional and re-check before quoting a number in public.
- Most findings below came from search-result summaries, not full page reads. The only pages read in full were the FCAR 2025 Statistical Review PDF, PayHOA's bookkeeping services page, and Florida Statutes s. 468.431 (summarised by the fetch tool, with the practices list paraphrased).

## 1. Revenue models: how HOA software vendors make money on the financial side

### Takeaway
The pattern across the market is a modest subscription plus usage revenue from payments, with services (bookkeeping, tax filing) layered on top. AppFolio is the clearest public proof: about three quarters of its revenue is usage-based "value-added services", not the subscription. Bank revenue share is widely believed to exist but no vendor discloses the terms.

### Cited Findings

**PayHOA (self-managed HOAs, own ledger)**
- [Vendor claim, help-centre figures stated as current November 2026] Subscription is tiered by unit count: 0–25 units $54/month ($49 billed yearly); 401–500 units $275/month ($249 billed yearly); over 500 units $0.55 per unit per month with a $275 minimum. 30-day free trial without a card. — [PayHOA pricing](https://payhoa.com/pricing); [PayHOA help centre](https://intercom.help/payhoa/en/articles/3496921)
- [Vendor claim, November 2026] Payment fees: $2.45 flat per ACH payment and 3.5% + $0.50 per card payment. The association can absorb the fee or pass it to the owner as a convenience fee. Cards cannot be switched off, so an association cannot run ACH-only. — [PayHOA help centre](https://intercom.help/payhoa/en/articles/18450947); [PayHOA help centre](https://intercom.help/payhoa/en/articles/3496921)
- [Secondary] One review lists the 401–500 tier at $274 rather than $275; PayHOA's own page is authoritative. — [ButterflyMX review](https://butterflymx.com/blog/payhoa-software-review/)
- [Secondary] PayHOA advertises a direct integration with Western Alliance Bank alongside support for any FDIC-insured bank. No revenue terms disclosed. — [PayHOA](https://www.payhoa.com/)
- [Vendor claim] PayHOA also sells "Hybrid Community Management powered by PayHOA" (page found, not read). — [PayHOA hybrid](https://www.payhoa.com/hybrid/)

**Buildium (property management and associations, own ledger)**
- [Secondary, sources conflict] Plan prices reported as Essential from $65, Growth from $202, Premium from $420 per month (one roundup dated 6 December 2026); earlier July 2026 captures show $62/$192/$400. An HOA-focused guide dated 20 October 2026 gives Essential at $80/month for up to 40 homes. Buildium's FAQ reportedly tells community association buyers to call for pricing. — [newfacedesign roundup](https://newfacedesign.com/blog/buildium-pricing); [hoozzee roundup](https://www.hoozzee.com/post/buildium-pricing-plans-fees-2026-2027); [The HOA Guide](https://www.thehoaguide.com/hoa-software-management/buildinglink-alternatives/)
- [Secondary] Payment fees: credit card 2.99% per transaction on all plans; incoming bank transfer about $2.35 on Essential, $1.35 on Growth, free for 12 months then $0.60 on Premium; outgoing vendor payment $0.50 or $0.99 depending on source (unresolved); $99 per bank account set-up for online payments on Essential. — [newfacedesign roundup](https://newfacedesign.com/blog/buildium-pricing); [The HOA Guide](https://www.thehoaguide.com/hoa-software-management/buildinglink-alternatives/)

**AppFolio (public company, own ledger)**
- [Confirmed via press release summary] Fiscal 2025 revenue grew 20% to $951 million; 2026 guidance $1,100–1,120 million. — [AppFolio FY2025 results, Nasdaq](https://www.nasdaq.com/press-release/appfolio-inc-announces-fourth-quarter-and-fiscal-year-2025-financial-results-2026-01)
- [Secondary] Value-added services are reported at about 76% of total revenue. They are usage-based: electronic payments, tenant screening, risk mitigation (insurance) products, onboarding services and AI workflow products. — [Yahoo Finance](https://finance.yahoo.com/news/appfolio-grew-free-cash-flow-193700851.html)
- [Secondary, earnings call] Q3 2025 value-added services revenue was $192 million, up 22% year over year; cost of revenue rose partly because more residents paid by credit card. — [Motley Fool Q3 2025 transcript](https://www.fool.com/earnings/call-transcripts/2025/11/27/appfolio-appf-q3-2025-earnings-call-transcript)

**Vantaca and CINC (management-company market, own ledgers, bank integrations)**
- [Vendor claim] Vantaca publishes a partner ecosystem that includes banking partners; one, Association Prime, reports just under $2 billion in association deposits. — [Vantaca partners](https://www.vantaca.com/partners)
- [Vendor claim] CINC advertises 38 direct bank integrations. One Florida Bank markets a community association programme as a CINC partner bank. — [CINC Systems](https://cincsystems.com/); [One Florida Bank programme booklet, 2023](https://www.onefloridabank.com/assets/files/99HlIVvV/r/Community+Association+Program_Booklet_Print+-+2023-web.pdf)
- [Secondary, opinion] A buyer guide written for banks describes association deposits as one of the largest specialty deposit pools that community banks leave on the table. — [Hudson buyer guide](https://www.hudson.co/buyer-guides/hoa-software-platforms)

**Embedded banking**
- [Vendor claim] Stripe's embedded banking for platforms (Treasury, now also marketed as Financial Accounts for platforms) lets a platform set and collect its own fees, and "qualifying platforms may also earn revenue on stored balances". No rate published. USD funds are held at partner banks; Stripe states FDIC pass-through insurance up to $250K. Prebuilt embedded finance components were in private preview on 2026 API versions. — [Stripe Treasury for platforms](https://stripe.com/Treasury/platforms); [Stripe docs](https://docs.stripe.com/treasury/connect/prebuilt-embedded-finance)

**Other fee lines**
- [Secondary] In the adjacent applicant-screening product, TenantEvaluation deducts its fee and rebates the remainder to the association or management company: a revenue-share model on owner-paid fees. — [TenantEvaluation blog](https://blog.tenantevaluation.ai/best-hoa-software-payments-banking/)

### Inferences
- For a platform already on Stripe, the payments line is the proven revenue lever. PayHOA's $2.45 ACH fee sits well above typical processor ACH cost, and its 3.5% + $0.50 card fee is above Buildium's reported 2.99%. There is room to price under PayHOA and still earn margin; exact margin depends on HOA Connect's Stripe rates, which were not researched here.
- PayHOA's refusal to let associations disable cards suggests card margin matters to its model.
- Deposit-based revenue needs either a bank partnership or embedded accounts. Neither requires owning the ledger, but both are far more valuable when the software is the system of record for balances by fund (operating vs reserve), because the bank relationship is sold on reconciliation.

### Gaps
- No source disclosed whether banks pay Vantaca, CINC, PayHOA or others, nor any revenue share or "software credit" amounts. These terms are private.
- Nothing found on Alliance Association Bank's vendor arrangements, lockbox pricing, or bill pay fees beyond Buildium's outgoing payment fee.
- Resale certificate and estoppel fee revenue for software vendors was not researched (no search run). Florida caps estoppel fees by statute (s. 720.30851 and s. 718.116(8)); the amounts were not verified in this session.
- Unit, Treasury Prime and Column were not researched. No current information on their status or pricing.
- PayHOA revenue or ARR is not public.

## 2. Size of the opportunity and investment activity

### Takeaway
Florida is the second-largest state with about 50,600 associations, and 30–40% of US associations are self-managed. Nationally, owners paid $124.2 billion in assessments in 2025, of which $31.1 billion went to reserves. Capital is flowing into the management-company end (Vantaca at $1.25 billion); the self-managed end has one funded leader (PayHOA) and no confirmed AI-native accounting entrant.

### Cited Findings
All FCAR figures are [Confirmed], read directly from the PDF, data as of 31 December 2025. FCAR describes them as curated estimates.
- 373,000 US community associations in 2025, 29.6 million housing units, 78.1 million residents. FCAR estimates 374,000–377,000 for 2026. — [FCAR 2025 Statistical Review](https://foundation.caionline.org/wp-content/uploads/2026/03/2025StatisticalReviewFoundation.pdf)
- HOAs are about 58–63% of the total, condominiums 35–40%, cooperatives 2–4%. — [FCAR 2025 Statistical Review](https://foundation.caionline.org/wp-content/uploads/2026/03/2025StatisticalReviewFoundation.pdf)
- $124.2 billion in assessments collected from homeowners in 2025. — [FCAR 2025 Statistical Review](https://foundation.caionline.org/wp-content/uploads/2026/03/2025StatisticalReviewFoundation.pdf)
- $31.1 billion of assessment dollars contributed to reserve funds in 2025. This is the annual contribution, not the total balance held. — [FCAR 2025 Statistical Review](https://foundation.caionline.org/wp-content/uploads/2026/03/2025StatisticalReviewFoundation.pdf)
- 30–40% of associations are self-managed, meaning they may use professional help for specific services but do not employ a manager or management company. — [FCAR 2025 Statistical Review](https://foundation.caionline.org/wp-content/uploads/2026/03/2025StatisticalReviewFoundation.pdf)
- 9,000–10,000 management companies; 60,000–65,000 community association managers; 2,555,000 board and committee volunteers. — [FCAR 2025 Statistical Review](https://foundation.caionline.org/wp-content/uploads/2026/03/2025StatisticalReviewFoundation.pdf)
- Florida: 50,600 associations, 10,882,000 residents, 4,473,000 units. Second only to California (51,700). — [FCAR 2025 Statistical Review](https://foundation.caionline.org/wp-content/uploads/2026/03/2025StatisticalReviewFoundation.pdf)

Investment activity:
- [Confirmed via press coverage] Vantaca announced a $300M+ minority growth investment on 15 October 2025, led by Cove Hill Partners with existing investor JMI Equity, at a $1.25 billion valuation; funds earmarked for AI. — [JMI Equity](https://www.jmi.com/?p=5145); [WilmingtonBiz](https://www.wilmingtonbiz.com/technology/2025/10/15/vantaca_secures_300m_investment_to_fuel_growth/26930)
- [Confirmed via press release] Vantaca acquired HOAi, an AI provider for HOA management, in November 2024. HOAi continues as a standalone product next to Vantaca's built-in assistant; coverage mentions financial automation and document research. — [PR Newswire](https://prnewswire.com/news-releases/vantaca-acquires-hoai-to-unlock-a-new-era-of-hoa-community-management-with-cutting-edge-ai-302310780.html); [WilmingtonBiz](https://www.wilmingtonbiz.com/technology/2024/11/21/vantaca_acquires_ai_technology_provider/26138)
- [Secondary] Vantaca is said to serve over 500 management companies and 6 million households; not confirmed by Vantaca. Aggregators disagree on total funding ($305M+ vs $605M). — [CB Insights](https://www.cbinsights.com/company/vantaca/financials)
- [Confirmed via press coverage] PayHOA (Lexington, Kentucky) raised a $27.5M Series A in May 2024 led by Elephant, its first outside money after bootstrapping. It said it was profitable with positive EBITDA and reported 652K+ users. The raise was tied to a new Payables module. — [TechCrunch, 15 May 2024](https://techcrunch.com/2024/05/15/meet-payhoa-a-profitable-and-once-bootstrapped-hoa-software-startup-that-just-landed-a-27-5m-series-a); [Inman](https://inman.com/2024/05/17/payhoa-closes-series-a-funding-round-of-27-5m)
- [Secondary] CINC Systems' latest listed funding is a private equity round from Spectrum Equity on 14 December 2023 (amount undisclosed); it acquired ONR on 6 January 2025. — [CB Insights](https://www.cbinsights.com/company/cinc-systems/financials)
- [Secondary] Assembly HOA, a Y Combinator-backed HOA accounting software company, lists only a pre-seed round on 15 June 2024. — [CB Insights](https://www.cbinsights.com/company/assembly-hoa/financials)
- [Unverified] A pitch page for a different, Louisiana-based "HOAi" describes seeking a $1.5M seed in 2026. No press confirmation of a close; do not confuse with the HOAi Vantaca bought. — [pitch page](https://hoai.pages.dev/pitch)

### Inferences
- Rough arithmetic, not a sourced figure: 30–40% of Florida's 50,600 associations implies roughly 15,000–20,000 self-managed associations in Florida, assuming Florida matches the national share. FCAR gives no state-level self-managed share.
- Rough arithmetic: $124.2 billion across 373,000 associations averages about $333,000 in annual assessments per association. Self-managed associations are smaller than average, so their share of the dollars is well below 30–40%.
- The money in this market is chasing AI for management companies. The self-managed segment is under-funded relative to its count, with PayHOA the only well-capitalised specialist found.

### Gaps
- Total reserve balances held by US associations: not in the Statistical Review (it reports annual contributions only). Not found elsewhere.
- Florida assessment and reserve dollar totals: not found. The full Fact Book dashboard may have them.
- No 2026 funding round or acquisition found for PayHOA, CINC or Vantaca. No valuation for PayHOA or CINC.
- No confirmed AI-native HOA bookkeeping startup with a 2025–2026 round was found. Absence of results from one search is weak evidence; Crunchbase and PitchBook were not queried directly.

## 3. Software plus service: bookkeeping sold on top of the software

### Takeaway
PayHOA is the reference model: software subscription plus an optional human bookkeeper from $199/month, with tax filing by a contracted CPA as a further add-on. Service pricing across vendors clusters around $150–$300/month minimums or about $10 per unit per month.

### Cited Findings
- [Confirmed, page read December 2026] PayHOA bookkeeping, monthly, billed on top of the software plan: 1–100 units $199; 101–200 $249; 201–300 $299; 301–400 $349; 401–500 $449; 501+ custom. — [PayHOA bookkeeping services](https://www.payhoa.com/solutions/bookkeeping-services/)
- [Confirmed] Add-ons: one bank account included, then $25 each; 50 transactions a month included, then $25 per extra 50; accrual accounting +$50 (cash basis is the default). — [PayHOA bookkeeping services](https://www.payhoa.com/solutions/bookkeeping-services/)
- [Confirmed] Tax: Form 1120-H preparation and filing from $399; full Form 1120 from $995; 1099 e-filing $15 per form. Prepared by PayHOA's contracted CPA. Audit services are not mentioned. — [PayHOA bookkeeping services](https://www.payhoa.com/solutions/bookkeeping-services/)
- [Confirmed] Included: dedicated bookkeeper, onboarding, monthly and yearly statements, general ledger postings, monthly accuracy checks, discrepancy resolution, budget preparation, owner invoice set-up. Not included: vendor payments (the association pays its own bills), catch-up work, tax filing. — [PayHOA bookkeeping services](https://www.payhoa.com/solutions/bookkeeping-services/)
- [Confirmed] One-year commitment with a first-year cancellation fee disclosed only at enrolment. — [PayHOA bookkeeping services](https://www.payhoa.com/solutions/bookkeeping-services/)
- [Secondary] Condo Control lists from $10 per unit per month including bookkeeping, billing and reporting. — [Condo Control](https://www.condocontrol.com/)
- [Secondary] Utopia Management association bookkeeping: $10 per homeowner, $150/month minimum, plus additional fees. — [Utopia Management](https://utopiamanagement.com/property-management/association-bookkeeping)
- [Secondary] EasyHOA bookkeeping services start at $299/month, custom quotes. — [EasyHOA](https://easyhoa.com/)

### Inferences
- PayHOA's default of cash basis with accrual as a paid extra is notable for Florida, where larger associations must report on an accrual basis under the statutory financial reporting tiers (the tier thresholds were not verified in this session; the adjacent research notes should cover them).
- PayHOA's bookkeeper does not pay vendors. That keeps the service away from "controlling or disbursing funds" (see section 7), which is probably deliberate.
- A bookkeeping service for a 28-unit condo at PayHOA would cost about $199 + $49–54 software, roughly $250/month before tax filing.

### Gaps
- No evidence found on how these services are received (reviews, attach rate, churn).
- No marketplace connecting associations to CPAs or bookkeepers was found. This was not searched for directly, so it remains open rather than a confirmed absence.
- HOA Start and Community Financials pricing: not found.

## 4. Build versus integrate precedents in other verticals

### Takeaway
Where the vertical has accounting rules a general ledger cannot express natively (funds, trust, owner ledgers), the winners own the ledger. Products that sit beside QuickBooks stay away from accounting entirely or offer QuickBooks as an optional export. Reliance on QuickBooks' API became more costly and riskier after Intuit began charging for API use in 2025.

### Cited Findings
- [Secondary, reviewers] Aplos is built as fund accounting with funds as a native dimension of the ledger; QuickBooks Online simulates funds with Classes, and sometimes Locations or Projects. QuickBooks keeps the wider ecosystem and suits simple finances or an accountant who already uses it. — [Grain Ledger comparison](https://grainledger.com/blog/aplos-vs-quickbooks); [LessAccounting comparison](https://www.lessaccounting.com/aplos-vs-quickbooks/)
- [Vendor claim, Aplos] Planning Center has no church accounting module; Aplos positions itself as the accounting companion. Churches bridge Planning Center to QuickBooks through manual export or third-party sync services and automation tools, none built in. — [Aplos](https://aplos.com/academy/the-accounting-software-solution-for-planning-center-online); [Zapier](https://zapier.com/apps/planning-center/integrations/quickbooks)
- [Vendor claim] Clio now offers Clio Accounting, its own legal accounting product with three-way trust reconciliation and trust bank feeds, synced to its practice management product. On select plans Clio still integrates with QuickBooks Online and Xero "if your accountant prefers to keep working there". — [Clio trust accounting](https://www.clio.com/features/trust-accounting); [Clio blog](https://www.clio.com/blog/quickbooks-trust-accounting/)
- [Confirmed via Intuit materials] Intuit launched the App Partner Program on 28 July 2025, with tiers carrying flat monthly fees plus variable, metered fees on "CorePlus" API calls. Variable fees were discounted 100% until 31 October 2025, with metered charges from 1 November 2025. — [Intuit partner FAQ](https://developer.intuit.com/app/developer/qbo/docs/get-started/partner-faq); [Intuit investor release](https://investors.intuit.com/_assets/_08ee5483ec4c057568cc8774f3fd6aad/intuit/news/2025-07-28_Intuit_Launches_New_App_Partner_Program_to_Drive_1261.pdf); [Apideck explainer](https://www.apideck.com/blog/quickbooks-api-pricing-and-the-intuit-app-partner-program); [Codat note](https://docs.codat.io/updates/250603-intuit-partner-program-changes)
- In HOA software itself, every funded specialist found (PayHOA, Buildium, AppFolio, Vantaca, CINC) runs its own ledger; see sections 1 and 2.

### Inferences
- Clio is the most instructive precedent: it started as a QuickBooks/Xero partner, later built its own accounting, and kept the sync as an option for accountants. That is the hybrid path: own ledger as the system of record, QuickBooks as an export for the outside professional.
- Planning Center shows the other stable position: do no accounting at all and leave it to a specialist. The unstable middle is doing half the accounting and depending on sync for the rest.
- Intuit's metering means a QuickBooks-dependent product now carries a platform cost and a pricing risk set by a company that also competes for the customer. Which API calls are CorePlus, and what HOA Connect's own integration would cost, should be checked against the current FAQ.

### Gaps
- No dated launch announcement for Clio Accounting was found, and no statement from Clio on why it built it. The "started as a partner, then built" sequence is my reading of its pages, not a sourced quote.
- Breeze ChMS, Buildium's stance on QuickBooks, construction software, and property-management trust accounting precedents were not found in the searches run.
- No documented case of a product failing because of QuickBooks sync was found. Developer reaction to Intuit's fees was thin in results.

## 5. What it takes to build a correct double-entry ledger

### Takeaway
The design rules are well documented and consistent across sources: entries are immutable once posted, corrections are new entries, and balances derive from entries. Commercial ledger APIs target fintech money movement and price by usage with minimum commitments, which is heavy for an HOA bookkeeping ledger with a few hundred entries a month per community.

### Cited Findings
- [Vendor engineering blog] Modern Treasury's design: only pending entries can be replaced; posted and archived entries are permanent. Pending, posted and available balances derive from summed fields. Double-entry is enforced at the application layer. — [Modern Treasury, enforcing immutability](https://www.moderntreasury.com/journal/enforcing-immutability-in-your-double-entry-ledger); [How to scale a ledger](https://www.moderntreasury.com/journal/how-to-scale-a-ledger-part-i)
- [Vendor engineering blog] Modern Treasury has written about how and why homegrown ledgers break (page found, not read). — [Modern Treasury](https://www.moderntreasury.com/journal/how-and-why-homegrown-ledgers-break)
- [Secondary] Modern Treasury describes annual terms, usage-based pricing and a minimum commitment; no public price list. — [Fintech Specs comparison](https://fintechspecs.com/blog/best-fintech-ledger-tools-startups/)
- [Secondary] Formance is open source and self-hostable, enforces double-entry at write level, and defines transactions in a scripting language (Numscript) so posting rules are version-controlled. Fragment is listed as a comparable operational ledger. TigerBeetle targets raw transaction throughput and is treated as an adjacent category. — [Fintech Specs comparison](https://fintechspecs.com/blog/best-fintech-ledger-tools-startups/); [Formance, how not to build a ledger](https://dev.to/formance/how-not-to-build-a-ledger-cfg)
- [Secondary, compliance vendors] SOC 1 covers controls relevant to customers' financial reporting and is what user auditors ask of service organisations that process financial transactions; SOC 2 covers security and data protection, and is what most technology companies pursue (one vendor says about 95%). A Type 2 report tests operating effectiveness over a period (sources say 3–6 or 6–12 months). — [Drata](https://drata.com/blog/soc-1-vs-soc-2); [Vanta](https://www.vanta.com/collection/soc-2/soc-1-vs-soc-2-which-one-do-you-need); [Scrut](https://www.scrut.io/post/soc-1-vs-soc-2-vs-soc-3)

### Inferences
- These products solve throughput and money-movement problems HOA Connect does not have. An HOA ledger is low volume; the hard part is accounting correctness (funds, accrual, period close, owner sub-ledgers), which the fintech ledger APIs do not provide. A ledger in the existing database with immutable posted entries, reversing corrections, a period lock and an audit trail is the likely fit.
- If HOA Connect's ledger becomes the association's book of record, auditors of larger associations may eventually ask for a SOC 1 report. SOC 2 is the more common first step and the one prospects and bank partners ask about.

### Gaps
- No pricing found for Fragment, Formance cloud, Twisp or TigerBeetle. Twisp, Medici and pgledger did not appear in results at all.
- No engineering cost or time estimate for building a ledger was found. Any figure in the final report would be an estimate.
- Whether PayHOA, Buildium or others hold SOC 1 or SOC 2 reports was not checked.
- SOC audit cost ranges were not found.

## 6. Bank data feeds

### Takeaway
Stripe Financial Connections has public per-use pricing and is the natural fit for a platform already on Stripe. Plaid's pricing is by quote. Coverage of small community banks and credit unions is the unverified risk for both.

### Cited Findings
- [Confirmed, Stripe pricing page] Stripe Financial Connections US rates: $1.50 per verified account; $0.10 per successful balance call; $1.50 per successful account-owner call; $0.30 per institution per account holder per month for a transactions feed. — [Stripe pricing](https://stripe.com/pricing)
- [Confirmed] Plaid publishes no list prices; pricing runs through sales and depends on product and volume. Its billing docs mention a free trial for teams created after 15 April 2026. — [Plaid billing docs](https://plaid.com/docs/account/billing/)
- [Vendor claim] Plaid claims connections to 12,000+ financial institutions. — [Rho comparison](https://www.rho.co/blog/plaid-vs-stripe)
- [Secondary] One comparison advises checking coverage for smaller credit unions before committing. — [Rho comparison](https://www.rho.co/blog/plaid-vs-stripe)

### Inferences
- At Stripe's listed rates, a transactions feed for an association with two bank accounts at one institution costs well under a dollar a month, small next to a $50+ subscription. (Whether the $0.30 applies per institution or per account should be confirmed on the pricing page.)
- A pilot against the specific Florida community banks that associations use is the only reliable coverage test. Manual statement upload (CSV or OFX) is the necessary fallback.

### Gaps
- MX and Finicity (Mastercard) were not researched.
- No independent success-rate or uptime data by institution size was found.
- Whether Financial Connections reaches the association-specialty banks (for example those partnered with CINC and Vantaca) was not checked.

## 7. Florida regulatory exposure

### Takeaway
Software that the board itself operates is not, on the face of the statute, community association management; a paid service in which the vendor's people control or disburse funds or prepare budgets and financial documents for an association over 10 units or $100,000 in budget is within the definition. Money transmission is a real question in Florida because the regulator has said it does not recognise an agent-of-the-payee exemption. Both points need Florida counsel before launch.

### Cited Findings
- [Confirmed, 2025 Florida Statutes] "Community association management" means listed practices "requiring substantial specialized knowledge, judgment, and managerial skill when done for remuneration and when the association or associations served contain more than 10 units or have an annual budget or budgets in excess of $100,000". — [s. 468.431, Florida Statutes](https://www.flsenate.gov/Laws/Statutes/2025/468.431)
- [Confirmed, list paraphrased by the fetch tool] The listed practices include controlling or disbursing association funds; preparing budgets or other financial documents; assisting with meeting notices and conduct; determining amounts due to the association; collecting amounts due before a lawsuit is filed; preparing and responding to assessment and estoppel certificates; negotiating contract terms; and coordinating maintenance. — [s. 468.431, Florida Statutes](https://www.flsenate.gov/Laws/Statutes/2025/468.431)
- [Confirmed] Exclusion: a person who performs clerical or ministerial functions under the direct supervision and control of a licensed manager, or who only performs maintenance and does not assist in the management services, is not required to be licensed. — [s. 468.431, Florida Statutes](https://www.flsenate.gov/Laws/Statutes/2025/468.431)
- [Confirmed via search summary] A firm may not engage or hold itself out as able to engage in community association management in Florida unless licensed. — [s. 468.432, Florida Statutes](https://www.flsenate.gov/Laws/statutes/2025/468.432)
- [Secondary, law firm article circa November 2020, may be outdated] Florida's Office of Financial Regulation has indicated it does not believe Florida's money transmission law exempts an "agent of a payee". A processor (TandP, LLC) petitioned for a declaratory statement that its merchant-agent processing model is not money transmission; the outcome was not in the result. Several other states have adopted explicit agent-of-payee exemptions. — [Morrison Foerster](https://mofo.com/resources/insights/201118-money-transmitter-florida)
- [Vendor claim] Stripe describes its US Treasury-for-platforms product as provided by Stripe Payments Company, a licensed money transmitter, with funds held at partner banks. — [Stripe Treasury for platforms](https://stripe.com/Treasury/platforms)

### Inferences
- The clerical exclusion only helps people supervised by a licensed manager. It does not cover an unsupervised software vendor's bookkeeping staff. A bookkeeping service sold to Florida associations above the 10-unit or $100,000 threshold looks like "preparing budgets or other financial documents" for remuneration, so it likely needs a licensed CAM and CAM firm, or delivery through licensed CPAs or licensed partner firms. Whether CPAs are exempt was not verified.
- 1033 Lenox at 28 units is above the 10-unit threshold, so this applies to the launch customer profile.
- Tools the board operates itself (the board approves and releases payments, the board generates its own reports) keep the vendor in the software role. Features where HOA Connect staff or automation decide and release payments on the association's behalf move toward "controlling or disbursing funds".
- The standard way to stay clear of money transmission is for owner payments to settle directly into the association's own bank account through the licensed processor (Stripe connected account in the association's name), with HOA Connect never holding or directing funds. This matches the current Stripe set-up as described in the task; the legal conclusion is not confirmed by any source found.

### Gaps
- No DBPR guidance, declaratory statement or case on whether a software vendor or remote bookkeeping service needs a CAM licence was found.
- The current Chapter 560 text was not read; whether Florida has since adopted an agent-of-payee exemption, and how the TandP petition was decided, are unknown.
- How PayHOA structures its bookkeeping service for Florida customers (licensed CAM firm or not) was not found.
- This section is research, not legal advice. Both questions should go to a Florida attorney before selling a bookkeeping service or adding bill pay.
