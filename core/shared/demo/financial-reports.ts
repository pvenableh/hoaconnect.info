/**
 * The demo community's reference reports (docs/spec-finance-levels.md §2):
 * the finance level `track`, and three published PDFs, an owners budget, an
 * owners year-end income statement and a board-only bank statement.
 *
 *   planDemoFinancialReports() — pure. The three rows, dated from `now`.
 *   seedDemoFinanceLevel()     — sets `modules.finance_level` to `track`,
 *                                merging over the stored map.
 *   seedDemoFinancialReports() — writes what is missing, by title. The PDFs
 *                                are stored as the upload route stores one: a
 *                                `record-financial-report` file in Records ›
 *                                Financial reports, counted toward storage.
 *                                Skipped where the collection has not been
 *                                created (pnpm create:financial-reports).
 *
 * Not indexed for Ask the HOA (that costs the wallet an embedding) and no
 * ledger entry is written; both come with a real publish. Refuses a community
 * that is not a demo.
 */
import { RECORD_FILE_MARKS } from "../records/files";
import { defaultReportTitle, fiscalYearOf, type ReportType } from "../finance/reports";
import { FINANCE_LEVEL_KEY } from "../finance/levels";
import { demoPdf } from "./scenario";

export interface DemoReportPlan {
  title: string;
  report_type: ReportType;
  period_start: string | null;
  period_end: string;
  source: "manager" | "bookkeeper" | "board" | "bank";
  audience: "owners" | "board";
  /** Days before now it was published. */
  publishedDaysAgo: number;
}

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Three reports, dated from `now` so the demo never reads stale. Pure. */
export function planDemoFinancialReports(now: Date): DemoReportPlan[] {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1;
  const budgetYear = m >= 10 ? y + 1 : y;
  const lastMonth = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
  const row = (r: Omit<DemoReportPlan, "title">): DemoReportPlan => ({ ...r, title: defaultReportTitle(r.report_type, r.period_start, r.period_end) });
  return [
    row({ report_type: "budget", period_start: `${budgetYear}-01-01`, period_end: `${budgetYear}-12-31`, source: "board", audience: "owners", publishedDaysAgo: 14 }),
    row({ report_type: "income_statement", period_start: `${y - 1}-01-01`, period_end: `${y - 1}-12-31`, source: "bookkeeper", audience: "owners", publishedDaysAgo: 60 }),
    row({
      report_type: "bank_statement",
      period_start: `${lastMonth.y}-${pad(lastMonth.m)}-01`,
      period_end: `${lastMonth.y}-${pad(lastMonth.m)}-${pad(lastDay(lastMonth.y, lastMonth.m))}`,
      source: "bank",
      audience: "board",
      publishedDaysAgo: 3,
    }),
  ];
}

export interface DemoFinanceCtx {
  dx: (endpoint: string, options?: RequestInit) => Promise<any>;
  dry: boolean;
  log: (msg: string) => void;
  now: Date;
}

const qs = (o: Record<string, any>) =>
  "?" + Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))}`).join("&");

/** `modules.finance_level = "track"`, every other key kept. */
export async function seedDemoFinanceLevel(c: DemoFinanceCtx, orgId: string, stored: unknown): Promise<void> {
  const modules = stored && typeof stored === "object" ? (stored as Record<string, unknown>) : {};
  if (modules[FINANCE_LEVEL_KEY] === "track") return;
  c.log(`  ${c.dry ? "(dry) " : ""}hoa_organizations: finance level Track`);
  if (c.dry) return;
  await c.dx(`/items/hoa_organizations/${orgId}`, { method: "PATCH", body: JSON.stringify({ modules: { ...modules, [FINANCE_LEVEL_KEY]: "track" } }) });
}

/** Records › Financial reports of the community, made if missing. Null: no root folder. */
async function reportsFolder(c: DemoFinanceCtx, root: string | null): Promise<string | null> {
  if (!root) return null;
  const child = async (parent: string, name: string): Promise<string> => {
    const found = ((await c.dx(`/folders${qs({ filter: { parent: { _eq: parent } }, fields: "id,name", limit: -1 })}`))?.data ?? []).find(
      (f: any) => String(f.name).toLowerCase() === name.toLowerCase()
    );
    if (found) return found.id;
    return (await c.dx("/folders", { method: "POST", body: JSON.stringify({ name, parent }) }))?.data?.id;
  };
  return child(await child(root, "Records"), "Financial reports");
}

export async function seedDemoFinancialReports(c: DemoFinanceCtx, t: { orgId: string; adminUserId: string }): Promise<void> {
  c.log("  Financial reports:");
  try {
    await c.dx("/fields/hoa_financial_reports/fiscal_year");
  } catch {
    c.log("  Financial reports skipped: hoa_financial_reports does not exist here (pnpm create:financial-reports).");
    return;
  }
  const org = (await c.dx(`/items/hoa_organizations/${t.orgId}${qs({ fields: "id,is_demo,folder,fiscal_year_start_month" })}`))?.data;
  if (!org || org.is_demo !== true) throw new Error(`Refusing to seed reports on ${t.orgId}: not a demo org`);
  const startMonth = Number(org.fiscal_year_start_month) >= 1 ? Number(org.fiscal_year_start_month) : 1;

  const have: Array<{ title: string }> =
    (await c.dx(`/items/hoa_financial_reports${qs({ filter: { organization: { _eq: t.orgId } }, fields: "id,title", limit: -1 })}`))?.data ?? [];
  const taken = new Set(have.map((r) => r.title));
  const folder = await reportsFolder(c, typeof org.folder === "string" ? org.folder : (org.folder?.id ?? null));

  let added = 0;
  for (const plan of planDemoFinancialReports(c.now)) {
    if (taken.has(plan.title)) continue;
    c.log(`  ${c.dry ? "(dry) " : ""}hoa_financial_reports: ${plan.title} (${plan.audience})`);
    if (c.dry) continue;
    const pdf = new Blob([demoPdf(plan.title, "Harborview Lofts reference report (demo copy).")], { type: "application/pdf" });
    const form = new FormData();
    form.append("title", plan.title);
    form.append("description", RECORD_FILE_MARKS.financialReport);
    if (folder) form.append("folder", folder);
    form.append("file", pdf, `${plan.report_type.replace(/_/g, "-")}-${plan.period_end}.pdf`);
    const fileId = (await c.dx("/files", { method: "POST", body: form }))?.data?.id;
    if (!fileId) throw new Error("report upload returned no id");
    await c.dx(`/files/${fileId}`, { method: "PATCH", body: JSON.stringify({ uploaded_by: t.adminUserId }) });
    const publishedAt = new Date(c.now.getTime() - plan.publishedDaysAgo * 86_400_000).toISOString();
    await c.dx("/items/hoa_financial_reports", {
      method: "POST",
      body: JSON.stringify({
        organization: t.orgId,
        title: plan.title,
        report_type: plan.report_type,
        period_start: plan.period_start,
        period_end: plan.period_end,
        fiscal_year: fiscalYearOf(plan.period_end, startMonth),
        file: fileId,
        source: plan.source,
        status: "published",
        audience: plan.audience,
        published_at: publishedAt,
        published_by: t.adminUserId,
      }),
    });
    added += pdf.size;
  }
  if (added) {
    const fresh = (await c.dx(`/items/hoa_organizations/${t.orgId}${qs({ fields: "storage_used_bytes" })}`))?.data;
    await c.dx(`/items/hoa_organizations/${t.orgId}`, { method: "PATCH", body: JSON.stringify({ storage_used_bytes: (Number(fresh?.storage_used_bytes) || 0) + added }) });
  }
}
