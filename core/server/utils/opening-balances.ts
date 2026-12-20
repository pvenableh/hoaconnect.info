/**
 * Balances on your first day (package 5.2, docs/spec-payments-onboarding.md
 * §3): the reads and the write behind `POST /api/org/money/opening/balances`
 * and its preview. The plan is pure (`core/shared/money/opening-balances.ts`);
 * this reads the community once, plans an import's stored balance lines or a
 * pasted list, and sends what is asked through `writeOpeningBatch`: one
 * `brought_forward` batch (with its fees part) and, for credits, one
 * `paid_ahead` batch. The board approves; `opening-post.ts` posts. There is no
 * other path.
 *
 * Guards (every route): admin or the Treasurer (`money:bill`) → payments or
 * funds → QuickBooks → demo (`requireOpeningWrite`) → the books open (409).
 */
import type { H3Event } from "h3";
import { createHash } from "node:crypto";
import * as directusSdk from "@directus/sdk";
import { operatingFundOf } from "#core/shared/funds/balances";
import { paidAheadHomes } from "#core/shared/money/paid-ahead";
import { longDay, type OpeningFund } from "#core/shared/money/opening";
import {
  BALANCE_KEY_PREFIX, balancePlanKey, balanceSnapshot, entriesFromImport, planBalances, planSummary, readBalanceGrid,
  type BalanceEntry, type BalancePlan,
} from "#core/shared/money/opening-balances";
import type { MoneyPdfDoc } from "#core/shared/reporting/receipt-pdf";
import { booksOpen, householdName, openingSpecs, readOpening, refuseOpening, storeOpeningFile, type OpeningAccess, type OpeningContext } from "./opening";
import { paidAheadSpecs } from "./paid-ahead";
import { writeOpeningBatch } from "./opening-writers";
import { renderMoneyPdf } from "./money-pdf";
import { DOCUMENT_BRAND_FIELDS, documentBrand } from "./document-brand";

const { readItems } = directusSdk;

export const IMPORT_BALANCE_FIELDS = ["id", "status", "file", "file_name", "counts", "balances", "date_created"] as const;

/** The import records that may hold balances: finished, not undone, newest first. */
export function importSpecs(orgId: string) {
  return {
    balanceImports: {
      collection: "setup_imports",
      filter: { organization: { _eq: orgId }, status: { _eq: "imported" } },
      fields: [...IMPORT_BALANCE_FIELDS],
      sort: ["-date_created"],
      limit: 20,
    },
  };
}

/** A finished import with balance lines (5.1's hand-over: `counts.state` "done"). */
export const isDoneImport = (r: any): boolean => r?.status === "imported" && (r?.counts?.state ?? "done") === "done";
export const importBalanceLines = (r: any): unknown[] => (Array.isArray(r?.balances) ? r.balances : []);

/** The newest finished import, and how many balance lines it holds (the newest holds them all: 5.1). */
export function newestImport(rows: readonly any[]): { id: string; fileName: string; lines: number; dateCreated: string | null } | null {
  const r = rows.find(isDoneImport);
  return r && importBalanceLines(r).length ? { id: String(r.id), fileName: String(r.file_name ?? "the import"), lines: importBalanceLines(r).length, dateCreated: r.date_created ?? null } : null;
}

export interface BalancesRead {
  ctx: OpeningContext;
  who: OpeningAccess;
  start: string;
  operatingFundId: string | null;
}

/** The one batched read every balances route makes. The route then guards (`requireOpeningWrite`) and calls `balancesRead`. */
export function readBalanceContext(orgId: string): Promise<OpeningContext> {
  // The same organization read, with what the grid's PDF needs of the brand.
  const { org } = openingSpecs(orgId);
  return readOpening(orgId, { org: { ...org, fields: [...new Set([...org.fields, ...DOCUMENT_BRAND_FIELDS])] }, ...paidAheadSpecs(orgId), ...importSpecs(orgId) });
}

/** After the guards: refuses until the books are open (409). */
export function balancesRead(ctx: OpeningContext, who: OpeningAccess): BalancesRead {
  if (!booksOpen(ctx) || !ctx.opening || !ctx.org?.books_start_date) refuseOpening(409, "Open the books first.", "books_not_open");
  return { ctx, who, start: String(ctx.org.books_start_date).slice(0, 10), operatingFundId: operatingFundOf(ctx.funds as any) };
}

/** Live charges in the first month from the start, to warn about January's bill entered as an old balance (§3.7). */
async function firstPeriodCharges(orgId: string, start: string): Promise<Array<{ unitId: string; fundId: string | null; cents: number }>> {
  const [y, m] = start.split("-").map(Number) as [number, number];
  const next = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-${start.slice(8, 10)}`;
  const rows = ((await getTypedDirectus().request(
    (readItems as any)("payment_requests", {
      filter: {
        organization: { _eq: orgId },
        due_date: { _gte: start, _lt: next },
        status: { _nin: ["canceled", "draft"] },
        request_type: { _neq: "balance_forward" },
      },
      fields: ["unit", "fund", "amount"],
      limit: -1,
    }),
  )) ?? []) as any[];
  const id = (v: unknown) => (v && typeof v === "object" ? String((v as any).id ?? "") : v ? String(v) : null);
  return rows.filter((r) => id(r.unit)).map((r) => ({ unitId: id(r.unit)!, fundId: id(r.fund), cents: Math.round(Number(r.amount ?? 0) * 100) }));
}

export interface BalanceSource {
  kind: "import" | "grid";
  importId: string | null;
  fileName: string | null;
  fileId: string | null;
  entries: BalanceEntry[];
  text: string | null;
}

/** Where the lines come from: an import's stored lines (by id) or the pasted list. */
export function sourceOf(r: BalancesRead, body: { importId?: string | null; text?: string | null }): BalanceSource {
  if (body.importId) {
    const rec = (r.ctx.read.balanceImports ?? []).find((x: any) => String(x.id) === body.importId);
    if (!rec || !isDoneImport(rec)) refuseOpening(404, "That import isn't here, or it was undone.", "no_import");
    const fileId = rec.file && typeof rec.file === "object" ? String(rec.file.id) : rec.file ? String(rec.file) : null;
    return { kind: "import", importId: String(rec.id), fileName: rec.file_name ?? null, fileId, entries: entriesFromImport(rec.balances), text: null };
  }
  const text = String(body.text ?? "");
  if (!text.trim()) refuseOpening(422, "Paste the list of homes and what each owes.", "nothing");
  return { kind: "grid", importId: null, fileName: null, fileId: null, entries: readBalanceGrid(text, r.ctx.funds.map((f) => ({ id: String(f.id), name: f.name, kind: f.kind, status: f.status }))), text };
}

export async function planOf(r: BalancesRead, source: BalanceSource): Promise<{ plan: BalancePlan; fingerprint: string }> {
  const { ctx } = r;
  const households = new Map(ctx.members.map((m: any) => [String(m.id), householdName(ctx.members, String(m.id))]));
  const homes = paidAheadHomes(ctx.read.homeLinks ?? [], ctx.read.homeUnits ?? [], households, r.start);
  const units = (ctx.read.homeUnits ?? []).map((u: any) => ({ unitId: String(u.id), unitNumber: String(u.unit_number ?? "").trim() }));
  const openCharges = source.entries.length ? await firstPeriodCharges(ctx.orgId, r.start) : [];
  const plan = planBalances(source.entries, {
    homes,
    units,
    funds: ctx.funds.map((f: OpeningFund) => ({ id: String(f.id), name: f.name, kind: f.kind, status: f.status })),
    adjustments: ctx.adjustments,
    startDate: r.start,
    openCharges,
    operatingFundId: r.operatingFundId,
  });
  return { plan, fingerprint: createHash("sha256").update(balancePlanKey(plan)).digest("hex").slice(0, 32) };
}

/** What the preview answers and the write's 409 carries. */
export function previewAnswer(r: BalancesRead, source: BalanceSource, p: { plan: BalancePlan; fingerprint: string }) {
  return {
    startDate: r.start,
    source: { kind: source.kind, importId: source.importId, fileName: source.fileName },
    plan: p.plan,
    summary: planSummary(p.plan.totals, p.plan.credits.length),
    fingerprint: p.fingerprint,
  };
}

// ── The grid's PDF: the board's document for a pasted list ──────────────────

// The PDF font has no U+2212 minus.
const pdfUsd = (c: number) => `${c < 0 ? "-" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function gridDoc(start: string, plan: BalancePlan, asker: string | null): MoneyPdfDoc {
  const t = plan.totals;
  return {
    kind: "Opening Balances",
    title: `Balances on ${longDay(start)}`,
    subtitle: ["From the association's records before HOA Connect", asker ? `Listed by ${asker}` : ""].filter(Boolean).join(" · "),
    kpis: [
      { label: "Homes", value: String(t.homes) },
      { label: "Owed", value: pdfUsd(t.broughtForwardCents) },
      { label: "Fees", value: pdfUsd(t.feesCents) },
      { label: "Credits", value: pdfUsd(t.creditCents) },
    ],
    tables: [
      {
        title: "Brought forward",
        head: ["Line", "Home", "Owner", "Fund", "Listed", "Fees", "Already", "Asked"],
        body: plan.broughtForward.map((l) => [String(l.line), l.unitNumber, l.owner, l.fundName, pdfUsd(l.enteredCents), pdfUsd(l.enteredFeesCents), pdfUsd(l.already + l.alreadyFees), pdfUsd(l.cents + l.feesCents)]),
        numeric: [4, 5, 6, 7],
        emptyText: "No home owes.",
      },
      {
        title: "Credits (paid ahead)",
        head: ["Line", "Home", "Owner", "Listed", "Already", "Asked"],
        body: plan.credits.map((l) => [String(l.line), l.unitNumber, l.owner, pdfUsd(l.enteredCents), pdfUsd(l.already), pdfUsd(l.cents)]),
        numeric: [3, 4, 5],
        emptyText: "No credits.",
      },
    ],
    notes: [...plan.listed.map((l) => `Line ${l.line}, ${l.home}: ${l.words}`), ...plan.problems.map((p) => `Line ${p.line}: ${p.words} Not sent.`)],
    footer: "",
    filename: `balances-${start}.pdf`,
  };
}

async function gridDocument(r: BalancesRead, plan: BalancePlan): Promise<string> {
  const asker = r.ctx.members.find((m: any) => String(m.user?.id ?? m.user ?? "") === r.who.userId);
  const doc = gridDoc(r.start, plan, asker ? [asker.first_name, asker.last_name].filter(Boolean).join(" ") || null : null);
  const bytes = await renderMoneyPdf(doc, await documentBrand(r.ctx.org));
  const stored = await storeOpeningFile(r.ctx.orgId, r.who.userId, { name: "file", filename: doc.filename, type: "application/pdf", data: bytes } as any);
  await addOrgStorageUsage(r.ctx.orgId, bytes.length);
  return stored.id;
}

// ── Send to the Board ───────────────────────────────────────────────────────

const batchAnswer = (out: Awaited<ReturnType<typeof writeOpeningBatch>> | null) =>
  out
    ? {
        replayed: out.replayed,
        approval: out.approval,
        lines: out.made.length,
        homes: new Set(out.made.map((a) => a.unitId)).size,
        totalCents: out.made.reduce((s, a) => s + Math.abs(a.amountCents + a.feesCents), 0),
        phrase: out.phrase,
      }
    : null;

export async function sendBalances(event: H3Event, r: BalancesRead, body: { clientKey: string; importId?: string | null; text?: string | null; fingerprint: string }) {
  const base = `${BALANCE_KEY_PREFIX}${body.clientKey}`;
  const keys = { bf: `${base}:bf`, pa: `${base}:pa` };
  const prior = { bf: r.ctx.adjustments.filter((a) => a.clientKey?.startsWith(`${keys.bf}:`)), pa: r.ctx.adjustments.filter((a) => a.clientKey?.startsWith(`${keys.pa}:`)) };
  const source = sourceOf(r, body);
  const year = Number(r.start.slice(0, 4)) - 1;

  // A replay: what was written answers (or is finished by writeOpeningBatch). Re-planning now would net
  // against the lines just written, so the fingerprint is not compared again.
  const replay = prior.bf.length > 0 || prior.pa.length > 0;
  let plan: BalancePlan | null = null;
  if (!replay || !prior.pa.length) {
    const p = await planOf(r, source);
    if (!replay && p.fingerprint !== body.fingerprint) {
      refuseOpening(409, "The balances changed since you checked them. Look again before sending.", "plan_changed", { preview: previewAnswer(r, source, p) });
    }
    plan = p.plan;
  }
  if (!replay && plan && !plan.broughtForward.length && !plan.credits.length) refuseOpening(422, "There is nothing to send to the board.", "nothing");

  const documentId = prior.bf[0]?.documentId ?? prior.pa[0]?.documentId ?? (source.kind === "import" ? source.fileId : null) ?? (plan ? await gridDocument(r, plan) : null);
  if (!documentId) refuseOpening(422, "The import's file is missing. Import the file again or paste the list.", "no_document");
  const src = { kind: source.kind, importId: source.importId };

  const bf =
    prior.bf.length || plan?.broughtForward.length
      ? await writeOpeningBatch(event, r.ctx, r.who, {
          kind: "brought_forward",
          clientKey: keys.bf,
          hold: false,
          documentId: documentId!,
          year,
          lines: prior.bf.length
            ? []
            : plan!.broughtForward.map((l) => ({
                memberId: l.memberId,
                unitId: l.unitId,
                fundId: l.fundId,
                cents: l.cents,
                feesCents: l.feesCents,
                reason: l.reason,
                snapshot: balanceSnapshot(src, l),
              })),
        })
      : null;
  const pa =
    prior.pa.length || plan?.credits.length
      ? await writeOpeningBatch(event, r.ctx, r.who, {
          kind: "paid_ahead",
          clientKey: keys.pa,
          hold: true,
          documentId: documentId!,
          year: Number(r.start.slice(0, 4)),
          lines: prior.pa.length
            ? []
            : plan!.credits.map((l) => ({
                memberId: l.memberId,
                unitId: l.unitId,
                cents: l.cents,
                reason: l.reason,
                snapshot: balanceSnapshot(src, { ...l, fundId: null }, true),
              })),
        })
      : null;
  return { replayed: replay, broughtForward: batchAnswer(bf), paidAhead: batchAnswer(pa) };
}
