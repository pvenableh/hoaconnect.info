/**
 * Who reads and imports the CSV files (docs/spec-payment-options.md §4, §6.6):
 * an admin; the outside accountant's `bookkeeper` grant reads them too.
 */
import type { H3Event } from "h3";
import { requirePaymentOptions } from "./payment-settings";

export async function requireLedgerFiles(event: H3Event, orgId: string, need: "read" | "import") {
  requirePaymentOptions();
  await requireUserSession(event);
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { members } = (await readItemsBatch({ members: orgMembersSpec(orgId) })) as { members: any[] };
  const hats = await orgHatsFrom(event, members ?? [], seatsOfMembers(members ?? [], orgId));
  if (!hats.isAdmin && !(need === "read" && hats.managerGrants?.bookkeeper === true)) {
    throw createError({ statusCode: 403, message: "Only an admin can do that." });
  }
  await requireModule(event, orgId, "payments");
  return { userId: hats.userId };
}

/** `from` and `to` from the query, as calendar days; the current year when left out. */
export function dayRange(query: Record<string, unknown>) {
  const year = new Date().getFullYear();
  const day = (v: unknown, fallback: string) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? String(v) : fallback);
  return { from: day(query.from, `${year}-01-01`), to: day(query.to, `${year}-12-31`) };
}
