/**
 * The desk's statements (docs/spec-payments-desk.md §5.5, D-26): for each
 * household asked for, the same ledger My account shows for the period, drawn
 * as a PDF document. Members of the community only.
 */
import { paymentOptionsOn } from "./payment-options";
import { waysFor } from "./ways-to-pay";
import { inlineQr } from "./ways-qr";
import { statementOfAccount } from "#core/shared/money/my-account";
import { buildPeriodStatementDoc } from "#core/shared/reporting/statement-pdf";
import { statementPeriod, type StatementPeriod } from "#core/shared/money/statement-period";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { fullName } from "#core/shared/members/display-name";
import { DOCUMENT_BRAND_FIELDS } from "./document-brand";
import { accountOf, readAccount } from "./my-account";
import { statementPayLinks } from "./statement-pay-link";
import type { IssuedPayLink } from "./pay-links";
import { payBlockFor } from "#core/shared/reporting/pay-block";

export interface StatementHousehold {
  memberId: string;
  name: string;
  firstName: string | null;
  email: string | null;
}

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const fdate = (d?: string | null) => formatCalendarDay(d ?? null);

/** `from` and `to` checked against the community's start date, and the asked members that are its own. */
export async function statementRequest(orgId: string, memberIds: string[], from: unknown, to: unknown) {
  const read = await readItemsBatch({
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: [...DOCUMENT_BRAND_FIELDS, "books_start_date"], limit: 1 },
    people: {
      collection: "hoa_members",
      filter: { organization: { _eq: orgId }, id: { _in: memberIds } },
      fields: ["id", "first_name", "last_name", "email", "user.email"],
      limit: -1,
    },
  });
  const period = statementPeriod(from, to, (read.org?.[0] as { books_start_date?: string | null } | undefined)?.books_start_date);
  if ("error" in period) throw createError({ statusCode: 422, message: period.error });
  const byId = new Map(((read.people ?? []) as any[]).map((p) => [String(p.id), p]));
  const households: StatementHousehold[] = memberIds.flatMap((id) => {
    const p = byId.get(id);
    return p ? [{ memberId: id, name: fullName(p) || "Household", firstName: p.first_name ?? null, email: p.email || p.user?.email || null }] : [];
  });
  return { period, households, unknown: memberIds.length - households.length, org: (read.org?.[0] ?? null) as Record<string, any> | null };
}

export async function periodStatementDoc(orgId: string, memberId: string, period: StatementPeriod, today: string) {
  return (await periodStatement(orgId, memberId, period, today)).doc;
}

/** The document, and what the household owes today: who gets the pay block (spec-pay-link §8.2). */
export async function periodStatement(orgId: string, memberId: string, period: StatementPeriod, today: string) {
  const data = await readAccount(orgId, memberId, null);
  const account = accountOf(data, { from: period.from, to: period.to }, today);
  const doc = buildPeriodStatementDoc({
    orgName: data.org.name,
    subject: data.subject,
    statement: statementOfAccount(account),
    fundNames: data.fundNames,
    currency: (v) => USD.format(v || 0),
    fdate,
    periodLabel: `${fdate(account.from)} – ${fdate(account.to)}`,
    to: account.to,
    generatedAt: new Date().toISOString(),
    testMode: data.org.testMode,
    past: account.to < today,
    note: period.note,
  });
  return { doc, owedCents: account.balance?.leftCents ?? 0, testMode: data.org.testMode };
}

export type PeriodStatement = Awaited<ReturnType<typeof periodStatement>>;

/** Put the pay block on each statement whose household owes and gets a link. One read, one write. */
export async function addPayBlocks(orgId: string, statements: Array<PeriodStatement & { memberId: string }>): Promise<Map<string, IssuedPayLink>> {
  const owing = statements.filter((s) => s.owedCents > 0).map((s) => s.memberId);
  const links = await statementPayLinks(orgId, owing);
  await addWays(orgId, statements.filter((s) => s.owedCents > 0));
  const out = new Map<string, IssuedPayLink>();
  for (const s of statements) {
    const link = s.owedCents > 0 ? links.get(s.memberId) : null;
    if (!link) continue;
    s.doc.payBlock = payBlockFor(link, { testMode: s.testMode });
    out.set(s.memberId, link);
  }
  return out;
}

/** "Ways to pay" after the balance, with each account's code; one batch for all (spec-payment-options §8). */
async function addWays(orgId: string, owing: Array<PeriodStatement & { memberId: string }>): Promise<void> {
  if (!paymentOptionsOn() || !owing.length) return;
  const ways = await waysFor(orgId, owing.map((s) => ({ memberId: s.memberId })), { appUrl: (useRuntimeConfig().public.appUrl as string) || "" });
  const { payTo } = await readItemsBatch({
    payTo: { collection: "pay_to_accounts", filter: { organization: { _eq: orgId } }, fields: ["id", "zelle_qr"], limit: -1 },
  });
  for (const s of owing) {
    const own = ways.get(s.memberId);
    if (own && !own.empty) s.doc.ways = { ways: own, qr: await inlineQr(own, (payTo ?? []) as any[]) };
  }
}

/** `items` through `run`, a few at a time: each household is its own read. */
export async function inGroups<T, R>(items: readonly T[], size: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(run))));
  return out;
}

export const uniqueIds = (v: unknown, max: number): string[] => {
  const list = typeof v === "string" ? v.split(",") : v;
  if (!Array.isArray(list) || !list.length || list.some((x) => typeof x !== "string" || !x.trim())) {
    throw createError({ statusCode: 400, message: "Pick at least one household." });
  }
  const ids = [...new Set(list.map((x: string) => x.trim()))];
  if (ids.length > max) throw createError({ statusCode: 400, message: `At most ${max} households at once.` });
  return ids;
};
