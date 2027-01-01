/**
 * Past bank payments connected to a project (docs/spec-project-story.md).
 *
 *   - Only past rows (before the books start): a current payment is an expense,
 *     which already names its project, so nothing is counted twice.
 *   - Connecting changes no figure and no label in Past Years, so a closed or
 *     shared year allows it.
 *   - Whoever connects must be able to edit the project AND read Past Years:
 *     the choices show the bank's words. What the project then shows is the
 *     date, the amount and what it was for, never the bank's words.
 *   - Nothing runs until the schema is there (`projectPaymentsReady`).
 */
import type { H3Event } from "h3";
import { deleteItem, readItems } from "@directus/sdk";
import { bankRefId, booksStartFrom, guardBank } from "#core/server/utils/bank";
import { createAs } from "#core/server/utils/create-as";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";
import { pastBooksGate, refusePast } from "#core/server/utils/past-books";
import { partyVendorLabel } from "#core/server/utils/payment-names";
import { filesReady } from "#core/server/utils/transaction-files";
import { isPastRow } from "#core/shared/bank/row-lines";
import { MAX_PAYMENT_LABEL, inCents, leftOfRow, paymentMatches, type PaymentChoice, type ProjectPayment } from "#core/shared/projects/payments";

const FIELDS = ["id", "paid_on", "amount", "label", "step", "row"];
const SHOWN = 40;

export const projectPaymentsReady = (): boolean => liveFieldsOf("project_payments", ["id"]).length > 0;

const day = (v: unknown) => String(v ?? "").slice(0, 10);

/** `papered`: the bank rows with an invoice or a receipt; null when they were not read. */
export const projectPaymentOut = (p: any, papered: ReadonlySet<string> | null = null, vendors: ReadonlyMap<string, string | null> | null = null): ProjectPayment => ({
  id: String(p.id),
  date: day(p.paid_on),
  amount: Number(p.amount) || 0,
  label: String(p.label ?? "Payment"),
  stepId: bankRefId(p.step),
  hasPaper: papered ? papered.has(String(bankRefId(p.row))) : null,
  vendorId: vendors?.get(String(bankRefId(p.row))) ?? null,
});

/** The vendor each past row is labelled with. A suggestion nobody confirmed is not one. */
export const rowVendorsSpec = (orgId: string) => ({
  collection: "bank_row_lines",
  fields: ["row", "vendor"],
  filter: { organization: { _eq: orgId }, vendor: { _nnull: true }, confirmed_by: { _nnull: true } },
  limit: -1,
});
/** By row id; null for a row split between vendors. */
export function rowVendors(lines: readonly any[] | null | undefined): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const l of lines ?? []) {
    const row = String(bankRefId(l.row));
    const vendor = bankRefId(l.vendor);
    out.set(row, out.has(row) && out.get(row) !== vendor ? null : vendor);
  }
  return out;
}

/** The invoices and receipts on this community's bank rows. A check image or another document is neither. */
export const paperedRowsSpec = (orgId: string) => ({
  collection: "transaction_file_rows",
  fields: ["row"],
  filter: { organization: { _eq: orgId }, row: { _nnull: true }, document: { kind: { _in: ["invoice", "receipt"] } } },
  limit: -1,
});
export const paperedRows = (links: readonly any[] | null | undefined): ReadonlySet<string> | null =>
  links ? new Set(links.map((l) => String(bankRefId(l.row)))) : null;
export const paymentPapersReady = (): boolean => projectPaymentsReady() && filesReady();

/** The project's connected payments, oldest first. */
export const projectPaymentsSpec = (orgId: string, projectId: string) => ({
  collection: "project_payments",
  fields: FIELDS,
  filter: { organization: { _eq: orgId }, project: { _eq: projectId } },
  sort: ["paid_on", "date_created"],
  limit: -1,
});

/** The caller may edit this project and read Past Years; the rows asked for, and what is connected already. */
async function gate(event: H3Event, orgId: string, projectId: string, write: boolean, rowId?: string) {
  if (!projectPaymentsReady()) refusePast(409, "not_ready", "Connecting payments is not switched on yet.");
  const meta = await getProjectMeta(projectId);
  if (meta.organization !== orgId) throw createError({ statusCode: 404, message: "Project not found" });
  await requireProjectsWrite(event, orgId, meta.team);
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canRead", "Connecting past payments to a project", {
    write,
    specs: {
      rows: {
        collection: "bank_transactions",
        fields: ["id", "date", "amount", "name", "merchant", "source", "vendor"],
        filter: { ...org, removed_at: { _null: true }, pending: { _eq: false }, amount: { _lt: 0 }, ...(rowId ? { id: { _eq: rowId } } : {}) },
        sort: ["-date", "id"],
        limit: -1,
      },
      connected: { collection: "project_payments", fields: ["id", "row", "amount"], filter: { ...org, ...(rowId ? { row: { _eq: rowId } } : {}) }, limit: -1 },
      ...(rowId
        ? {}
        : {
            lines: { collection: "bank_row_lines", fields: ["row", "vendor"], filter: { ...org, vendor: { _nnull: true } }, limit: -1 },
            vendors: { collection: "hoa_vendors", fields: ["id", "name", "company"], filter: org, limit: -1 },
            team: { collection: "hoa_projects_vendors", fields: ["hoa_vendors_id"], filter: { hoa_projects_id: { _eq: projectId } }, limit: -1 },
          }),
    },
  });
  const start = booksStartFrom(read);
  const rows = (read.rows ?? []).filter((r) => isPastRow({ date: String(r.date), source: r.source }, start));
  const leftOf = (r: any) => leftOfRow(r.amount, (read.connected ?? []).filter((c) => bankRefId(c.row) === String(r.id)).map((c) => c.amount));
  return { viewer, read, rows, leftOf };
}

/** Past payments with something left to connect: this project's vendors first, then the newest. */
export async function paymentChoices(event: H3Event, orgId: string, projectId: string, typed: string): Promise<{ choices: PaymentChoice[]; more: number }> {
  const { read, rows, leftOf } = await gate(event, orgId, projectId, false);
  const names = new Map((read.vendors ?? []).map((v) => [String(v.id), partyVendorLabel(v)]));
  const ours = new Set((read.team ?? []).map((v) => bankRefId(v.hoa_vendors_id)));
  const lineVendor = new Map((read.lines ?? []).map((l) => [String(bankRefId(l.row)), bankRefId(l.vendor)]));
  const all = rows
    .map((r): PaymentChoice => {
      const vendor = lineVendor.get(String(r.id)) ?? bankRefId(r.vendor);
      return {
        rowId: String(r.id),
        date: day(r.date),
        name: String(r.name || r.merchant || "Bank payment"),
        left: leftOf(r),
        total: Math.abs(Number(r.amount)),
        suggested: !!vendor && ours.has(vendor),
        vendor: (vendor && names.get(vendor)) || null,
      };
    })
    .filter((c) => c.left > 0 && paymentMatches(c, typed))
    .sort((a, b) => Number(b.suggested) - Number(a.suggested) || b.date.localeCompare(a.date));
  return { choices: all.slice(0, SHOWN), more: Math.max(0, all.length - SHOWN) };
}

export async function connectPayment(event: H3Event, orgId: string, projectId: string, input: { rowId?: unknown; amount?: unknown; label?: unknown; stepId?: unknown }): Promise<ProjectPayment> {
  const rowId = String(input.rowId ?? "").trim();
  const label = String(input.label ?? "").replace(/\s+/g, " ").trim();
  if (!rowId) refusePast(400, "row_required", "Choose the payment.");
  if (!label) refusePast(400, "label_required", "Say what it was for.");
  if (label.length > MAX_PAYMENT_LABEL) refusePast(400, "label_long", `Keep what it was for under ${MAX_PAYMENT_LABEL} characters.`);
  const { viewer, rows, leftOf } = await gate(event, orgId, projectId, true, rowId);
  const row = rows[0];
  if (!row) refusePast(404, "not_found", "That payment is not in this community's past bank rows.");
  const left = leftOf(row);
  const amount = input.amount == null || input.amount === "" ? left : inCents(input.amount) / 100;
  if (!(amount > 0)) refusePast(left ? 400 : 409, "bad_amount", left ? "Enter an amount above zero." : "All of that payment is already connected to a project.");
  if (inCents(amount) > inCents(left)) refusePast(409, "too_much", `Only $${left.toLocaleString("en-US", { minimumFractionDigits: 2 })} of that payment is left to connect.`);
  const stepId = input.stepId ? String(input.stepId) : null;
  if (stepId) {
    const steps = (await getTypedDirectus().request(
      readItems("hoa_project_events", { filter: { id: { _eq: stepId }, project: { _eq: projectId } }, fields: ["id"], limit: 1 } as never),
    )) as unknown[];
    if (!steps?.length) refusePast(404, "no_step", "That step is not on this project.");
  }
  const made = await guardBank(() =>
    createAs<any>("project_payments", { organization: orgId, project: projectId, row: rowId, step: stepId, paid_on: day(row!.date), amount, label }, viewer.userId, { query: { fields: FIELDS } }),
  );
  return projectPaymentOut(made);
}

/** Take a payment off the project. The bank row and its label stay as they are. */
export async function disconnectPayment(event: H3Event, orgId: string, projectId: string, id: string): Promise<void> {
  // The row is not looked at, so none is read: an id no row has.
  await gate(event, orgId, projectId, true, "00000000-0000-0000-0000-000000000000");
  const directus = getTypedDirectus();
  const mine = (await directus.request(
    readItems("project_payments" as never, { filter: { id: { _eq: id }, project: { _eq: projectId }, organization: { _eq: orgId } }, fields: ["id"], limit: 1 } as never),
  )) as unknown[];
  if (!mine?.length) refusePast(404, "not_found", "That payment is not on this project.");
  await directus.request(deleteItem("project_payments" as never, id as never));
}
