// @vitest-environment node
/**
 * The branded documents walk (docs/plan-branded-documents.md BD.6): draws every
 * generated document for four scratch brands into PDFs, so they can be looked
 * at as pictures. No live data, nothing sent. Skipped unless asked:
 *
 *   DRAW_DOCUMENTS=/some/folder pnpm vitest run tests/walk/branded-documents.walk.test.ts
 *
 * then render the PDFs to PNG (docs/notes/branded-documents-walk/README.md).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, it } from "vitest";
import type { DocumentBrand } from "#core/shared/documents/letterhead";
import { renderMoneyPdf, payBlockFor } from "#core/server/utils/money-pdf";
import { buildReceiptDoc } from "#core/shared/reporting/receipt-pdf";
import { buildPeriodStatementDoc, buildYearEndDoc } from "#core/shared/reporting/statement-pdf";
import { buildFinancialReportDoc } from "#core/shared/reporting/report-pdf";
import { buildStatement } from "#core/shared/receivables/statement";
import { renderMeetingPaperPdf } from "#core/server/utils/meeting-paper-pdf";
import { meetingPaperLayout } from "#core/shared/meetings/paper/layout";
import { renderLaunchLetters } from "#core/server/utils/launch-letter";
import { renderRegisterPdf } from "#core/server/utils/register-pdf";
import { renderSignedCopyPdf } from "#core/server/utils/form-signed-copy";
import { summaryDoc } from "#core/server/utils/past-report-files";
import { gridDoc } from "#core/server/utils/opening-balances";
import { drawReportDoc } from "#core/app/composables/useReportPdf";
import { renderLaunchEmail } from "#core/server/utils/launch-email";
import { launchBill } from "#core/shared/money/launch-kit";
import { ATTENDEES, MEETING, nestedAgenda, sampleMinutes } from "../server/__fixtures__/meeting-paper-samples";

const OUT = process.env.DRAW_DOCUMENTS;

const png = (svg: string) => sharp(Buffer.from(svg)).png().toBuffer().then((b) => new Uint8Array(b));

async function brands(): Promise<Record<string, DocumentBrand>> {
  const wide = await png(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="160"><rect width="600" height="160" fill="#ffffff"/><circle cx="80" cy="80" r="64" fill="#1f4e79"/><rect x="170" y="40" width="400" height="34" fill="#1f4e79"/><rect x="170" y="90" width="300" height="22" fill="#7aa6cc"/></svg>`);
  const tall = await png(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="300"><polygon points="80,10 150,120 10,120" fill="#b8862b"/><rect x="30" y="130" width="100" height="150" fill="#e8c872"/><rect x="65" y="220" width="30" height="60" fill="#7a5a1c"/></svg>`);
  const icon = await png(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" rx="48" fill="#2f7d4f"/><polygon points="128,40 216,120 40,120" fill="#ffffff"/><rect x="72" y="120" width="112" height="96" fill="#ffffff"/></svg>`);
  return {
    "wide-logo": {
      name: "The Lenox Plaza Condominium Owners Association of Upper Manhattan",
      legalName: null,
      addressLines: ["1234 Martin Luther King Junior Boulevard, Building Three, Management Office", "New York, NY 10027"],
      accent: "#1F4E79",
      logo: wide,
      icon: null,
      contactLine: null,
    },
    "tall-logo-gold": {
      name: "Harborview Lofts",
      legalName: null,
      addressLines: ["88 Water Street", "Portland, ME 04101"],
      accent: "#E8C872",
      logo: tall,
      icon: null,
      contactLine: null,
    },
    "icon-only": {
      name: "Maple Ridge Homeowners Association",
      legalName: null,
      addressLines: ["PO Box 410", "Asheville, NC 28801"],
      accent: "#2F7D4F",
      logo: null,
      icon,
      contactLine: null,
    },
    "name-only": {
      name: "Oak Court",
      legalName: null,
      addressLines: ["1 Oak Street", "Austin, TX 78701"],
      accent: "#B42318",
      logo: null,
      icon: null,
      contactLine: null,
    },
  };
}

const currency = (v?: number | null) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v || 0);
const fdate = (d?: string | null) => (d ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "-");

const OP = "op";
const RES = "res";
const fundNames = new Map([[OP, "Operating"], [RES, "Roof Reserve"]]);

/** Two years of monthly dues and payments: about two pages. */
function longStatement(twoFunds: boolean) {
  const charges: any[] = [];
  const allocations: any[] = [];
  for (let m = 0; m < 24; m += 1) {
    const day = `${2025 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}-01`;
    charges.push({ id: `d${m}`, title: `Monthly dues ${day.slice(0, 7)}`, amount: 425, fundId: null, dueDate: day });
    if (twoFunds && m % 6 === 0) charges.push({ id: `r${m}`, title: `Roof assessment ${day.slice(0, 7)}`, amount: 1200, fundId: RES, dueDate: day });
    if (m < 22) allocations.push({ kind: "payment", chargeId: `d${m}`, fundId: OP, amount: 425, date: day.replace(/01$/, "05"), method: "check", reference: String(1000 + m) });
  }
  return buildStatement({ charges, allocations, from: "2025-01-01", to: "2026-12-31", operatingFundId: OP } as any);
}

const link = { url: "https://app.hoaconnect.test/pay/abcdefghijklmnopqrstuvwxyz0123456789", shortUrl: "https://hoac.test/p/K7M2QX9R4T", code: "K7M2-QX9R-4T", expiresAt: "2027-02-10T00:00:00Z" };

function statementDoc(name: string, twoFunds: boolean, withPay: boolean) {
  const doc = buildPeriodStatementDoc({
    orgName: name,
    subject: "Unit 4B · Ada Ruiz",
    statement: longStatement(twoFunds),
    fundNames,
    currency,
    fdate,
    periodLabel: "Jan 1, 2025 - Dec 31, 2026",
    to: "2026-12-31",
    generatedAt: "2026-12-20T12:00:00Z",
    note: "Your community began using HOA Connect on March 1, 2025; earlier activity is carried in the opening balance.",
  });
  if (withPay) doc.payBlock = payBlockFor(link);
  return doc;
}

function financialDoc(name: string) {
  const series = Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, "0")}`, income: 18000 + i * 120, expense: 15500 + i * 90, net: 2500 + i * 30, runningBalance: 40000 + i * 2600 }));
  return buildFinancialReportDoc({
    orgName: name,
    rangeLabel: "Last 12 months",
    generatedAt: "2026-12-20T12:00:00Z",
    summary: { totalIncome: 223920, totalExpense: 191940, net: 31980, openingBalance: 40000, closingBalance: 71980 } as any,
    hasOpening: true,
    series: series as any,
    incomeCats: [{ category: "dues", total: 204000, share: 0.91 }, { category: "fees", total: 19920, share: 0.09 }] as any,
    expenseCats: [{ category: "insurance", total: 82000, share: 0.43 }, { category: "landscaping", total: 54000, share: 0.28 }, { category: "utilities", total: 55940, share: 0.29 }] as any,
    aging: {
      rows: [
        { memberName: "Ada Ruiz", current: 425, d1_30: 425, d31_60: 0, d61_90: 0, d90_plus: 0, outstanding: 850, oldestDueDate: "2026-11-01" },
        { memberName: "Lee Park", current: 0, d1_30: 0, d31_60: 425, d61_90: 425, d90_plus: 1275, outstanding: 2125, oldestDueDate: "2026-06-01" },
      ],
      totals: { current: 425, d1_30: 425, d31_60: 425, d61_90: 425, d90_plus: 1275, outstanding: 2975 },
    } as any,
    funds: [
      { name: "Operating", opening: 30000, moneyIn: 180000, moneyOut: 170000, transfersIn: 0, transfersOut: 12000, balance: 28000, committed: 4000, target: null },
      { name: "Roof Reserve", opening: 10000, moneyIn: 43920, moneyOut: 21940, transfersIn: 12000, transfersOut: 0, balance: 43980, committed: 0, target: 250000 },
    ],
    fundLabel: null,
    currency,
    monthLabel: (k: string) => new Date(`${k}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }),
    catLabel: (c: string) => c[0]!.toUpperCase() + c.slice(1),
    fdate,
  });
}

async function browserPdf(doc: any, brand: DocumentBrand): Promise<Buffer> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const pdf = new jsPDF({ unit: "pt", format: "letter", compress: true });
  drawReportDoc(pdf, autoTable, doc, brand);
  return Buffer.from(pdf.output("arraybuffer"));
}

const pastReport = (year: number): any => ({
  year,
  startDate: "2025-03-01",
  openingCents: 4_012_300,
  closingCents: 4_388_150,
  totalIn: { cents: 22_392_000 },
  totalOut: { cents: 22_016_150 },
  in: [{ fund: "Operating", label: "Owner dues", cents: 20_400_000 }, { fund: "Roof Reserve", label: "Roof assessment", cents: 1_992_000 }],
  out: [{ fund: "Operating", label: "Insurance", cents: 8_200_000 }, { fund: "Operating", label: "Landscaping", cents: 5_400_000 }, { fund: null, label: "Utilities", cents: 8_416_150 }],
  notLabelled: [{ label: "Checking ...4821", cents: 31_500 }],
  accounts: [
    {
      label: "Checking ...4821",
      openingCents: 4_012_300,
      closingCents: 4_388_150,
      in: { cents: 22_392_000 },
      out: { cents: 22_016_150 },
      openingCheck: { matches: false, openingSaysCents: 4_000_000, statementsCents: 4_012_300 },
      months: Array.from({ length: 12 }, (_, i) => ({ month: `2025-${String(i + 1).padStart(2, "0")}`, openingCents: 4_012_300 + i * 3100, in: { cents: 1_866_000 }, out: { cents: 1_834_679 }, closingCents: 4_015_400 + i * 3100, proof: i === 6 ? "does_not_add_up" : i === 7 ? "not_proved" : "adds_up" })),
    },
  ],
  fundFigures: {
    operatingFundId: OP,
    funds: [
      { fundId: OP, name: "Operating", heldCents: 3_100_000, elsewhereCents: 0, heldBy: [], openingFrom: "statements", openingCents: 3_000_000, collected: { cents: 20_400_000 }, otherIncome: { cents: 0 }, spent: { cents: 21_000_000 }, moved: { cents: -1_200_000 }, shouldHoldCents: 1_200_000 },
      { fundId: RES, name: "Roof Reserve", heldCents: null, elsewhereCents: 1_288_150, heldBy: ["a"], openingFrom: "typed", openingCents: 1_012_300, collected: { cents: 1_992_000 }, otherIncome: { cents: 0 }, spent: { cents: 0 }, moved: { cents: 1_200_000 }, shouldHoldCents: 4_204_300 },
    ],
    notSplit: { rows: [], cents: 0 },
  },
  compare: null,
});

const balancePlan = (): any => ({
  totals: { homes: 14, broughtForwardCents: 1_284_500, feesCents: 12_500, creditCents: 85_000 },
  broughtForward: Array.from({ length: 14 }, (_, i) => ({ line: i + 2, unitNumber: `${100 + i}`, owner: ["Ada Ruiz", "Lee Park", "Dana Kim", "Sam Ortiz"][i % 4], fundName: i % 3 ? "Operating" : "Roof Reserve", enteredCents: 85_000 + i * 1000, enteredFeesCents: i % 5 ? 0 : 2500, already: 0, alreadyFees: 0, cents: 85_000 + i * 1000, feesCents: i % 5 ? 0 : 2500 })),
  credits: [{ line: 17, unitNumber: "204", owner: "Robin Ames", enteredCents: 85_000, already: 0, cents: 85_000 }],
  listed: [{ line: 9, home: "Unit 107", words: "Two owners on record; the first is named." }],
  problems: [{ line: 18, words: "No home called 999." }],
});

const household: any = {
  memberId: "m1",
  names: "Ana Ruiz and Luis Ruiz",
  greeting: "Ana and Luis",
  address: ["1234 Martin Luther King Junior Blvd, Apt 4B", "New York, NY 10027"],
  addressSource: "mailing",
  units: [
    { unitId: "u1", label: "Unit 4B", owed: [{ chargeId: "c1", label: "December dues", cents: 42_500, dueDate: "2026-12-01" }, { chargeId: "c2", label: "Roof assessment, first part", cents: 120_000, dueDate: "2026-12-15" }], later: [], firstBill: { label: "January dues", cents: 42_500, dueDate: "2027-01-01", postsOn: "2026-12-22", chargeIds: [] }, duesWords: "Your dues: $1,275.00 a quarter, billed monthly: $425.00 on the 1st." },
    { unitId: "u2", label: "Parking P12", owed: [{ chargeId: "c3", label: "Parking, December", cents: 7_500, dueDate: "2026-12-01" }], later: [], firstBill: null, duesWords: null },
  ],
  owedTodayCents: 170_000,
  onItsWayCents: 0,
  creditCents: 5_000,
  toPayNowCents: 207_500,
  payNowChargeIds: ["c1", "c2", "c3"],
  recipients: [],
  letterOnly: true,
};

describe.runIf(OUT)("branded documents walk", () => {
  it("draws every document for every brand", async () => {
    const all = await brands();
    for (const [key, brand] of Object.entries(all)) {
      const dir = join(OUT!, key);
      mkdirSync(dir, { recursive: true });
      const put = (name: string, bytes: Buffer) => writeFileSync(join(dir, `${name}.pdf`), bytes);
      const paper = { logo: brand.logo, icon: brand.icon, accent: brand.accent };
      const layoutOf = (kind: "agenda" | "minutes", blocks: any) =>
        meetingPaperLayout({ kind, status: "posted", blocks, meeting: MEETING, attendees: ATTENDEES, community: brand.name, timeZone: "America/New_York", postedAt: "2027-01-07T15:00:00Z" });

      put("01-agenda", await renderMeetingPaperPdf(paper, layoutOf("agenda", nestedAgenda())));
      put("02-minutes", await renderMeetingPaperPdf(paper, layoutOf("minutes", sampleMinutes())));
      put("03-launch-letter", await renderLaunchLetters(
        { brand, date: "December 20, 2026", intro: "Our community now takes dues online.\n\nThis letter lists what your home owes today and the bills coming due, with three ways to pay.", signOff: "The Board of Directors", feeWords: "the card fee before you pay", checkWords: "Mail a check to 1 Oak Street, Austin, TX 78701, with your unit number on it.", paymentsUrl: "https://app.hoaconnect.test/oak/payments", questions: "board@oakcourt.test or (512) 555-0134" },
        [{ household, block: payBlockFor(link) }],
      ));

      const receiptBase = { orgName: brand.name, transactionId: "8f3a21c0-1111-2222-3333-444455556666", date: "2026-12-05", paidBy: "Ada Ruiz", currency: (v: number) => currency(v), fdate: (d: string) => fdate(d) };
      put("04-receipt-desk", await renderMoneyPdf(buildReceiptDoc({ ...receiptBase, method: "Check 1042", lines: [{ what: "December dues", fund: "Operating", cents: 42_500 }], feeCents: 0, totalCents: 42_500 }), brand));
      put("05-receipt-pay-link", await renderMoneyPdf(buildReceiptDoc({
        ...receiptBase,
        method: "Visa ending 4242",
        forName: "Luis Ruiz",
        lines: [
          { unit: "Unit 4B", what: "December dues", fund: "Operating", cents: 42_500 },
          { unit: "Unit 4B", what: "Roof assessment, first part", fund: "Roof Reserve", cents: 120_000 },
          { unit: "Parking P12", what: "Parking, December", fund: "Operating", cents: 7_500 },
        ],
        feeCents: 5_238,
        totalCents: 175_238,
        creditCents: 5_000,
      }), brand));

      put("06-statement-pay-block", await renderMoneyPdf(statementDoc(brand.name, true, true), brand));
      put("07-statement-no-pay-block", await renderMoneyPdf(statementDoc(brand.name, false, false), brand));
      put("08-year-end-statement", await renderMoneyPdf(buildYearEndDoc({
        orgName: brand.name, subject: "Unit 4B · Ada Ruiz", statement: longStatement(true), fundNames, currency, fdate, periodLabel: "Jan 1 - Dec 31, 2026", to: "2026-12-31", year: 2026,
        paid: { byFund: new Map([[OP, 935_000], [RES, 240_000]]), heldCents: 0, totalCents: 1_175_000, feeCents: 5_238, interestCents: 0, collectionCents: 0 },
      }), brand));
      put("09-batch-statements", await renderMoneyPdf([statementDoc(brand.name, false, true), statementDoc(brand.name, true, true), statementDoc(brand.name, false, false)], brand));
      put("10-past-books-summary", await renderMoneyPdf(summaryDoc(pastReport(2025)), brand));
      put("11-opening-balances", await renderMoneyPdf(gridDoc("2025-03-01", balancePlan(), "Dana Kim"), brand));
      put("12-browser-statement-pay-block", await browserPdf(statementDoc(brand.name, true, true), brand));
      put("13-browser-statement-no-pay-block", await browserPdf(statementDoc(brand.name, false, false), brand));
      put("14-browser-financial-report", await browserPdf(financialDoc(brand.name), brand));
      put("15-register", await renderRegisterPdf({
        title: "Who handles what",
        subtitle: "As of December 20, 2026",
        head: ["Job", "Who", "Cadence", "Basis", "Last verified"],
        sections: ["Building", "Money", "Grounds", "Records"].map((title, s) => ({
          title,
          body: Array.from({ length: 6 }, (_, i) => [`${title} job ${i + 1}: check the boiler room, log readings and report anything unusual to the board`, i % 2 ? "Management company (Hudson Property Partners)" : "Lee Park, Treasurer", ["Monthly", "Quarterly", "Yearly"][i % 3]!, i % 3 ? "Bylaws: Article IV, Section 2" : "Unknown", i % 2 ? "Never" : `December ${s * 6 + i + 2}, 2026`]),
        })),
        footer: "Generated 2026-12-20 · HOA Connect",
        filename: "register.pdf",
      }, brand));
      put("16-signed-copy", await renderSignedCopyPdf({
        formTitle: "Pet registration and acknowledgment of the 2027 community rules and regulations",
        description: "I have read the community rules adopted by the board on November 14, 2026, including the pet, parking and quiet-hours sections, and I agree to follow them.",
        memberName: "Ana Ruiz",
        signedName: "Ana M. Ruiz",
        signedAt: "2026-12-18T15:42:10Z",
        ip: "203.0.113.24",
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_2) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15",
      }, brand));
      // The launch email, its logo swapped for the scratch PNG so it shows from a file.
      const mark = brand.logo ?? brand.icon;
      // The file's own size, as Directus keeps it: read from the PNG.
      const size = (b: Uint8Array) => ({ width: new DataView(b.buffer, b.byteOffset).getUint32(16), height: new DataView(b.buffer, b.byteOffset).getUint32(20) });
      const { html } = renderLaunchEmail({
        organization: { id: key, name: brand.name, slug: key, street_address: brand.addressLines[0], city: "Austin", state: "TX", zip: "78701", email: "board@example.test", settings: { colors: [{ primary: brand.accent }], ...(brand.logo ? { logo: { id: "logo-file", ...size(brand.logo) } } : {}), ...(brand.icon ? { icon: { id: "logo-file", ...size(brand.icon) } } : {}), email_footer_text: "Questions? Ask the board." } },
        board: [{ name: "Pat Rivera", title: "president" }, { name: "Lee Park", title: "treasurer" }] as any,
        appUrl: "https://app.hoaconnect.test",
        directusUrl: "https://d.test",
        subject: "How to pay your dues online",
        intro: "Our community now takes dues online.\n\nBelow is what your home owes today and the bills coming due.",
        signOff: "The Board of Directors",
        greeting: household.greeting,
        unit: null,
        bill: launchBill(household),
        link: { url: link.url, shortUrl: link.shortUrl, worksUntil: "Feb 10, 2027" },
        feeWords: "the card fee before you pay",
        checkWords: "Mail a check to 1 Oak Street, Austin, TX 78701, with your unit number on it.",
        complianceFooter: { html: "<p>You get this because you own a home here.</p>", text: "" },
      });
      const src = mark ? `data:image/png;base64,${Buffer.from(mark).toString("base64")}` : "";
      writeFileSync(join(dir, "17-launch-email.html"), html.replace(/https:\/\/d\.test\/assets\/logo-file\?[^"')\s]*/g, src));
    }
  }, 120_000);
});
