/**
 * GET /api/org/money/bookkeeper-pack?orgId=&month=YYYY-MM — the bookkeeper's
 * pack (docs/spec-payments-desk.md §20, D-49): `hoa-<slug>-<YYYY-MM>-bookkeeper.zip`
 * with postings.csv, settlements.csv, not-settled.csv, stripe-account.csv
 * (docs/spec-payout-clarity.md §5.3) and read-me.txt, and the past-books worksheet's `past-<year>.csv` (and `-compared.csv`) files.
 *
 * Who: an admin, a board seat (money:read) or a manager with the `bookkeeper`
 * grant (D-51). Then the module (payments or receivables). Off while
 * QuickBooks leads (409, D-52). One batched read; nothing is written.
 */
import archiver from "archiver";
import { packFileName, postingsCsv, settlementsCsv, notSettledCsv, stripeAccountCsv, readMe } from "#core/shared/money/bookkeeper-pack";
import { packOf, packReaderOf, packRowsFrom, pastPackFiles, readPack } from "#core/server/utils/bookkeeper-pack";
import { householdName } from "#core/server/utils/opening";

export default defineEventHandler(async (event) => {
  const r = await readPack(event);
  const reader = await packReaderOf(event, r);
  await requireAnyModule(event, r.orgId, ["payments", "receivables"]);
  const pack = packOf(r);
  const past = await pastPackFiles(event, r);

  const org = r.read.org?.[0] ?? {};
  const me = (r.read.members ?? []).find((m: any) => String(m?.user?.id ?? m?.user ?? "") === reader.userId);
  const madeBy = (me ? householdName(r.read.members ?? [], String(me.id)) : null) ?? (reader.isAdmin ? "An admin" : "A board member");

  const archive = archiver("zip", { zlib: { level: 6 } });
  const chunks: Buffer[] = [];
  archive.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve, reject) => {
    archive.on("end", () => resolve());
    archive.on("error", reject);
  });
  archive.append(postingsCsv(pack), { name: "postings.csv" });
  archive.append(settlementsCsv(pack), { name: "settlements.csv" });
  archive.append(notSettledCsv(pack), { name: "not-settled.csv" });
  archive.append(stripeAccountCsv(packRowsFrom(r.read), r.month), { name: "stripe-account.csv" });
  for (const f of past) archive.append(f.text, { name: f.name });
  archive.append(readMe(pack, { community: org.name || "Community", madeAt: new Date().toISOString(), madeBy, pastFiles: past.map((f) => f.name) }), { name: "read-me.txt" });
  await archive.finalize();
  await done;

  setHeader(event, "Content-Type", "application/zip");
  setHeader(event, "Content-Disposition", `attachment; filename="${packFileName(org.slug, pack.month)}"`);
  setHeader(event, "Cache-Control", "no-store");
  return Buffer.concat(chunks);
});
