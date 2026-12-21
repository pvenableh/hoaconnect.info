/**
 * GET /api/org/money/export/invoices.zip?orgId=&from=&to= — the charges as
 * QuickBooks Online invoice import files, 100 to a file, with the steps
 * (docs/spec-payment-options.md §6.6).
 */
import archiver from "archiver";
import { cents } from "#core/shared/money/charge-corrections";
import { INVOICES_README, invoicesCsv } from "#core/shared/payments/csv-export";
import { dayRange, requireLedgerFiles } from "#core/server/utils/ledger-files";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = String(query.orgId ?? "");
  await requireLedgerFiles(event, orgId, "read");
  const { from, to } = dayRange(query);
  const read = await readItemsBatch({
    charges: {
      collection: "payment_requests",
      filter: { _and: [{ organization: { _eq: orgId } }, { status: { _neq: "draft" } }, { due_date: { _gte: from } }, { due_date: { _lte: to } }] },
      fields: ["id", "title", "request_type", "status", "amount", "date_created", "due_date", "member.id", "member.last_name", "unit.unit_number"],
      sort: ["due_date", "date_created"],
      limit: -1,
    },
  });
  // The name QuickBooks knows the household by, where one is matched; no map before its schema.
  const names = await readItemsBatch({
    map: { collection: "quickbooks_customer_map", filter: { organization: { _eq: orgId } }, fields: ["member", "qbo_name"], limit: -1 },
  }).then(
    (r) => new Map(((r.map ?? []) as any[]).filter((m) => m.member && m.qbo_name).map((m) => [String(m.member.id ?? m.member), String(m.qbo_name)])),
    () => new Map<string, string>(),
  );
  const files = invoicesCsv(
    ((read.charges ?? []) as any[]).map((c) => ({
      id: String(c.id),
      title: String(c.title ?? ""),
      requestType: c.request_type ?? null,
      status: String(c.status ?? ""),
      cents: cents(c.amount),
      createdOn: c.date_created ?? null,
      dueOn: c.due_date ?? null,
      customer: names.get(String(c.member?.id ?? c.member)) ?? [c.unit?.unit_number, c.member?.last_name].filter(Boolean).join(" "),
    })),
  );
  if (!files.length) throw createError({ statusCode: 404, message: "There are no invoices in those dates." });

  const archive = archiver("zip", { zlib: { level: 6 } });
  const chunks: Buffer[] = [];
  archive.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve, reject) => {
    archive.on("end", () => resolve());
    archive.on("error", reject);
  });
  files.forEach((csv, i) => archive.append(csv, { name: `invoices-${String(i + 1).padStart(2, "0")}.csv` }));
  archive.append(INVOICES_README, { name: "README.txt" });
  await archive.finalize();
  await done;
  setHeader(event, "Content-Type", "application/zip");
  setHeader(event, "Content-Disposition", `attachment; filename="invoices-${from}-to-${to}.zip"`);
  setHeader(event, "Cache-Control", "private, no-store");
  return Buffer.concat(chunks);
});
