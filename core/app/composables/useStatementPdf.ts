// useStatementPdf — read one account statement and save it as a PDF
// (docs/spec-receivables.md §6, Decided 9). GET receivables/statement answers
// the `buildStatement` result; `buildStatementDoc` turns it into the document
// model and `useReportPdf` draws it in the browser (jsPDF loads on the click).
// The route decides who may ask: an owner gets their own household, a caller
// with receivables read any unit or household.
import { buildPeriodStatementDoc } from "../../shared/reporting/statement-pdf";
import { statementOfAccount, type MyAccount } from "../../shared/money/my-account";
import type { Statement } from "../../shared/receivables/statement";
import type { OwnerBalance } from "../../shared/money/owner-balance";
import { formatCalendarDay } from "../../shared/calendar-day";
import { payBlockFor, type PayBlockLink } from "../../shared/reporting/pay-block";
import type { WaysToPay } from "../../shared/payments/ways";

interface StatementResponse {
  subject: { kind: "unit" | "member"; id: string; name: string };
  from: string;
  to: string;
  fundNames: Record<string, string>;
  statement: Statement;
  testMode?: boolean;
  balance?: OwnerBalance;
  /** The period began before the community's start date (D-77). */
  startNote?: string | null;
  /** The household's pay link, when something is owed: the QR code on page one. */
  payLink?: PayBlockLink | null;
  /** The owner's own statement: where to send money (spec-payment-options §8). */
  ways?: WaysToPay | null;
}

export interface StatementQuery {
  unitId?: string;
  memberId?: string;
  from?: string;
  to?: string;
}

/** A statement of the caller's own account, filtered as My account is. */
export interface MyStatementQuery {
  from?: string;
  to?: string;
  unitId?: string;
  fundId?: string;
  payer?: string;
}

export function useStatementPdf(orgId: Ref<string | null | undefined>, orgName?: Ref<string | null | undefined>) {
  const { busy: drawing, downloadReportPdf } = useReportPdf();
  const { read: readBrand } = useDocumentBrand(orgId);
  const reading = ref(false);
  const busy = computed(() => reading.value || drawing.value);

  const currency = (v?: number | null) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v || 0);
  const fdate = (d?: string | null) => formatCalendarDay(d ?? null);

  async function draw(res: StatementResponse): Promise<void> {
    const doc = buildPeriodStatementDoc({
      orgName: orgName?.value ?? null,
      subject: res.subject.name,
      statement: res.statement,
      fundNames: new Map(Object.entries(res.fundNames ?? {})),
      currency,
      fdate,
      periodLabel: `${fdate(res.from)} – ${fdate(res.to)}`,
      to: res.to,
      generatedAt: new Date().toISOString(),
      testMode: res.testMode === true,
      balance: res.balance ?? null,
      past: res.to < new Date().toISOString().slice(0, 10),
      note: res.startNote ?? null,
      ways: res.ways ?? null,
    });
    if (res.payLink) doc.payBlock = payBlockFor(res.payLink, { testMode: res.testMode === true });
    await downloadReportPdf(doc, readBrand());
  }

  /** The owner's own statement, from My account's lines (waivers and pending payments included). */
  async function downloadMine(q: MyStatementQuery = {}): Promise<void> {
    if (!orgId.value || busy.value) return;
    reading.value = true;
    try {
      const a = await $fetch<MyAccount & { payLink?: PayBlockLink | null }>("/api/org/money/my-account", { query: { orgId: orgId.value, ...q, payLink: "1" } });
      // Where to send money, on the caller's own statement. Not switched on: no block.
      const mine = q.payer ? null : await $fetch<{ ways?: WaysToPay }>("/api/org/money/my-ways", { query: { orgId: orgId.value } }).catch(() => null);
      const narrowed = [q.unitId && a.units.find((u) => u.id === q.unitId)?.label, q.fundId && a.funds.find((f) => f.id === q.fundId)?.name].filter(Boolean);
      await draw({
        subject: { kind: "member", id: "", name: [a.subject, ...narrowed].join(" · ") },
        from: a.from,
        to: a.to,
        fundNames: a.fundNames,
        statement: statementOfAccount(a),
        testMode: a.testMode,
        startNote: a.startNote,
        payLink: a.payLink ?? null,
        ways: mine?.ways ?? null,
        // The balance lines are the whole account: not under a filtered or a past statement.
        ...(!q.unitId && !q.fundId && a.to >= new Date().toISOString().slice(0, 10) ? { balance: a.balance } : {}),
      });
    } finally {
      reading.value = false;
    }
  }

  /** Read and save; throws the route's refusal so the caller can say it. */
  async function download(q: StatementQuery = {}): Promise<void> {
    if (!orgId.value || busy.value) return;
    reading.value = true;
    try {
      await draw(await $fetch<StatementResponse>("/api/org/receivables/statement", { query: { orgId: orgId.value, ...q } }));
    } finally {
      reading.value = false;
    }
  }

  return { download, downloadMine, busy };
}
