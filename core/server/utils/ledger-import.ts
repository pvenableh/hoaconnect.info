/**
 * Reading an imported file against this community (docs/spec-payment-options.md
 * §6.6). The import re-reads the file and checks its hash against the preview's.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { parseLedgerCsv, type LedgerKind } from "#core/shared/payments/csv-import";
import { setupOf } from "#core/shared/payments/options";
import { householdRows, linkSpec } from "./setup-change";

export const IMPORT_BODY = z
  .object({ orgId: z.string().min(1), kind: z.enum(["balance", "payment"]), text: z.string().max(1_100_000), hash: z.string().optional(), offset: z.number().int().min(0).optional() })
  .strict();

export const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");

export async function readImport(orgId: string, kind: LedgerKind, text: string) {
  const read = await readItemsBatch({
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["is_demo", "payment_setup", "payment_options"], limit: 1 },
    units: { collection: "hoa_units", filter: { organization: { _eq: orgId } }, fields: ["id", "unit_number"], limit: -1 },
    links: linkSpec(orgId),
  });
  const org = (read.org?.[0] ?? {}) as Record<string, any>;
  if (org.is_demo) throw createError({ statusCode: 403, message: "The demo community takes no imports.", data: { reason: "demo" } });
  const { setup } = setupOf(org);
  // Another system's figures are kept aside; ours are recorded as payments, where the app records them.
  if (setup === "quickbooks_bookkeeper_bills" || (org.payment_options?.offline_recorder === "bookkeeper" && setup !== "other_system")) {
    throw createError({ statusCode: 409, message: "Your bookkeeper records payments in QuickBooks.", data: { reason: "bookkeeper_records" } });
  }
  if (setup !== "other_system" && kind === "balance") {
    throw createError({ statusCode: 409, message: "Balances are imported only when another system bills.", data: { reason: "payments_only" } });
  }
  const parsed = parseLedgerCsv(text, {
    kind,
    units: ((read.units ?? []) as any[]).map((u) => ({ id: String(u.id), number: String(u.unit_number ?? "") })),
    today: new Date().toISOString().slice(0, 10),
  });
  if (parsed.ok === false) throw createError({ statusCode: 422, message: parsed.error });
  const billed = new Map(householdRows((read.links ?? []) as any[]).map((h) => [h.unitId, h]));
  return { setup, rows: parsed.rows, problems: parsed.problems, billed };
}
