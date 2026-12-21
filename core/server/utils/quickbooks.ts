/**
 * The lead lock (docs/spec-quickbooks.md §4, Decided Q3 and Q6): while a
 * community's QuickBooks link is not frozen and its mode is `quickbooks_leads`,
 * QuickBooks owns invoices and payments and every app money write refuses with
 * 409 `quickbooks_leads`.
 *
 * Before the schema is applied the `quickbooks_links` collection does not
 * exist and Directus answers 403 for it. That answer means "no link": the
 * lock is off, the money write goes on, and the miss is remembered for a
 * minute so the route pays for no second failed read. A check that fails for
 * any other reason throws, as any read does.
 */
import { readItems, updateItem } from "@directus/sdk";

const MISSING_FOR_MS = 60_000;
let missingUntil = 0;

/** Directus answers FORBIDDEN for a collection that does not exist yet. */
export function schemaMissing(e: unknown): boolean {
  const err = e as { errors?: Array<{ extensions?: { code?: string } }>; response?: { status?: number } } | null;
  return err?.errors?.[0]?.extensions?.code === "FORBIDDEN" || err?.response?.status === 403;
}

/** Forget a remembered miss (tests). */
export function resetAccountingLeadCache(): void {
  missingUntil = 0;
}

/** Writing to QuickBooks (docs/spec-quickbooks-push.md §2): off until the schema is applied and `QUICKBOOKS_PUSH=1`. Off, nothing new is named in a read. */
export function quickbooksPushOn(): boolean {
  return process.env.QUICKBOOKS_PUSH === "1";
}

const LEAD_KEY = "__quickbooks_lead";

export function leadFilter(orgId: string) {
  return { organization: { _eq: orgId }, mode: { _eq: "quickbooks_leads" }, status: { _neq: "frozen" } };
}

const hasRow = (rows: unknown): boolean => Array.isArray(rows) && rows.length > 0;

/** Does QuickBooks lead this community's money? False before the schema, never an error for that. */
export async function accountingLead(orgId: string): Promise<boolean> {
  if (!orgId || Date.now() < missingUntil) return false;
  try {
    const rows = await getTypedDirectus().request(
      readItems("quickbooks_links" as never, { filter: leadFilter(orgId) as never, fields: ["id"] as never, limit: 1 })
    );
    return hasRow(rows);
  } catch (e) {
    if (!schemaMissing(e)) throw e;
    missingUntil = Date.now() + MISSING_FOR_MS;
    return false;
  }
}

/**
 * A route's own batch with the link read inside it: one request, no extra
 * serial read. `batch` is the route's `readItemsBatch`. If the collection is
 * missing, the batch runs again without it and the miss is remembered.
 * `read` is the route's rows, without the link. With `linkFields`, the leading
 * link's row is returned too (null when QuickBooks does not lead).
 */
export async function readBatchWithLead<K extends string>(
  batch: (specs: Record<string, any>) => Promise<Record<string, any[]>>,
  specs: { [P in K]?: any },
  orgId: string,
  linkFields?: readonly string[]
): Promise<{ read: Record<K, any[]>; lead: boolean; link?: Record<string, any> | null }> {
  if (!orgId || Date.now() < missingUntil) return { read: (await batch(specs)) as Record<K, any[]>, lead: false };
  const withLink = { ...specs, [LEAD_KEY]: { collection: "quickbooks_links", fields: ["id", ...(linkFields ?? [])], filter: leadFilter(orgId), limit: 1 } };
  try {
    const { [LEAD_KEY]: link, ...read } = (await batch(withLink)) as Record<string, any[]>;
    return { read: read as Record<K, any[]>, lead: hasRow(link), ...(linkFields ? { link: (link?.[0] as Record<string, any>) ?? null } : {}) };
  } catch (e) {
    if (!schemaMissing(e)) throw e;
    missingUntil = Date.now() + MISSING_FOR_MS;
    return { read: (await batch(specs)) as Record<K, any[]>, lead: false };
  }
}

export const QUICKBOOKS_LEADS_TEXT = "QuickBooks leads this community's invoices and payments. Make this change in QuickBooks.";

/** 409 `quickbooks_leads`. */
export function refuseWhileQuickbooksLeads(): never {
  throw createError({ statusCode: 409, statusMessage: QUICKBOOKS_LEADS_TEXT, message: QUICKBOOKS_LEADS_TEXT, data: { reason: "quickbooks_leads" } });
}

/** The guard for a route with no batch of its own. */
export async function requireNoAccountingLead(orgId: string): Promise<void> {
  if (await accountingLead(orgId)) refuseWhileQuickbooksLeads();
}

/**
 * Keep `hoa_organizations.quickbooks_leads` equal to `accountingLead`. The HOA
 * Admin policy's payment_schedules update and delete permissions read it, since
 * schedules are written from the browser straight to Directus (see
 * scripts/add-quickbooks-lead-flag.ts). Call it after a link is created or
 * frozen. A failed write is logged, not thrown: the link write already
 * happened, and the app's own routes read the link, not the flag. Before the
 * flag's field exists Directus answers 403, which is the same "no schema yet".
 */
export async function syncQuickbooksLeadFlag(orgId: string): Promise<void> {
  if (!orgId) return;
  try {
    const leads = await accountingLead(orgId);
    await getTypedDirectus().request(updateItem("hoa_organizations" as never, orgId as never, { quickbooks_leads: leads } as never, { fields: ["id"] } as never));
  } catch (e) {
    if (!schemaMissing(e)) console.warn(`[quickbooks] ${orgId}: could not update quickbooks_leads (${(e as Error)?.message ?? "unknown"}).`);
  }
}

export const QUICKBOOKS_MIRRORED_TEXT = "This charge is a copy of a QuickBooks invoice. Change it in QuickBooks.";

/**
 * A charge copied from QuickBooks stays read-only after the link is frozen
 * (Decided 10: disconnect freezes the rows), when the lead lock no longer
 * holds: 409 `quickbooks_mirrored`. `source` is an existing field.
 */
export function refuseMirroredCharge(charge: { source?: unknown } | null | undefined): void {
  if (charge?.source === "quickbooks") {
    throw createError({ statusCode: 409, statusMessage: QUICKBOOKS_MIRRORED_TEXT, message: QUICKBOOKS_MIRRORED_TEXT, data: { reason: "quickbooks_mirrored" } });
  }
}
