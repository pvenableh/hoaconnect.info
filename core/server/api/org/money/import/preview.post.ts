/** POST /api/org/money/import/preview — what a file would bring in (docs/spec-payment-options.md §6.6). Writes nothing. */
import { requireLedgerFiles } from "#core/server/utils/ledger-files";
import { hashOf, IMPORT_BODY, readImport } from "#core/server/utils/ledger-import";

export default defineEventHandler(async (event) => {
  const parsed = IMPORT_BODY.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Choose a CSV file under 1 MB." });
  const { orgId, kind, text } = parsed.data;
  await requireLedgerFiles(event, orgId, "import");
  const { rows, problems, billed, setup } = await readImport(orgId, kind, text);
  return {
    hash: hashOf(text),
    records: setup === "other_system" ? ("kept" as const) : ("payments" as const),
    rows: rows.map((r) => ({ line: r.line, unit: r.unitNumber, day: r.day, amount: r.cents / 100, household: billed.get(r.unitId)?.name ?? null })),
    problems,
  };
});
