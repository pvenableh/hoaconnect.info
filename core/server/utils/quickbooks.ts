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
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { ownersOf, RECORD_KINDS, type Owner, type OwnerLink, type PaymentSetup, type RecordKind } from "#core/shared/quickbooks/owners";
import { originOf } from "#core/shared/quickbooks/origin";
import type { OwnerViewInput } from "#core/shared/quickbooks/owner-view";

const MISSING_FOR_MS = 60_000;
let missingUntil = 0;
/** QUICKBOOKS_PUSH=1 before the push fields exist: the lock falls back to the lead lock, remembered for a minute. */
let pushMissingUntil = 0;
/** Fields every applied `quickbooks_links` has (the lead lock's fallback reads these, never a push field). */
const LEGACY_LINK_FIELDS = ["mode", "status"] as const;

/** Directus answers FORBIDDEN for a collection that does not exist yet. */
export function schemaMissing(e: unknown): boolean {
  const err = e as { errors?: Array<{ extensions?: { code?: string } }>; response?: { status?: number } } | null;
  return err?.errors?.[0]?.extensions?.code === "FORBIDDEN" || err?.response?.status === 403;
}

/** Forget a remembered miss (tests). */
export function resetAccountingLeadCache(): void {
  missingUntil = 0;
  pushMissingUntil = 0;
}

/** Writing to QuickBooks (docs/spec-quickbooks-push.md §2): off until the schema is applied and `QUICKBOOKS_PUSH=1`. Off, nothing new is named in a read. */
export function quickbooksPushOn(): boolean {
  return process.env.QUICKBOOKS_PUSH === "1";
}

const LEAD_KEY = "__quickbooks_lead";

/**
 * "QuickBooks bills": a link in `quickbooks_leads` that is not frozen. With the
 * push flag on, a link still `confirming` is not one either (spec-quickbooks-push §6).
 */
export function leadFilter(orgId: string) {
  return {
    organization: { _eq: orgId },
    mode: { _eq: "quickbooks_leads" },
    status: quickbooksPushOn() ? { _nin: ["frozen", "confirming"] } : { _neq: "frozen" },
  };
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

// ── The lock per record (docs/spec-quickbooks-push.md §6) ───────────────────
//
// With QUICKBOOKS_PUSH unset every function below answers exactly as the lead
// lock above: every kind is owned by QuickBooks while it leads, by the app
// otherwise, and a refusal is today's 409 `quickbooks_leads`. Nothing new is
// named in a read.

/** The link fields the lock reads with the push flag on. */
export const OWNER_LINK_FIELDS = ["id", "realm_id", "mode", "status", "offline_recorder", "push_from", "push_state"] as const;

const OWNER_SETUP_KEY = "__quickbooks_setup";

const ownersAll = (o: Owner): Record<RecordKind, Owner> => Object.fromEntries(RECORD_KINDS.map((k) => [k, o])) as Record<RecordKind, Owner>;

/** The owners while the push flag is off: today's lead lock, for every kind. */
const legacyOwners = (lead: boolean): Record<RecordKind, Owner> => ownersAll(lead ? "quickbooks" : "app");

export interface OwnersRead {
  owners: Record<RecordKind, Owner>;
  /** QuickBooks bills (setup C): today's `lead`. */
  lead: boolean;
  /** Flag on: the link not frozen. Flag off: as readBatchWithLead's (the leading link, only with `linkFields`). */
  link: Record<string, any> | null;
  setup: PaymentSetup | null;
}

function ownersFromRows(link: Record<string, any> | null, setup: PaymentSetup | null): OwnersRead {
  const owners = ownersOf({ setup, link: (link as OwnerLink | null) ?? null });
  const lead = !!link && link.mode === "quickbooks_leads" && link.status !== "frozen" && link.status !== "confirming";
  return { owners, lead, link, setup };
}

const setupOf = (rows: unknown): PaymentSetup | null => {
  const v = Array.isArray(rows) ? (rows[0] as { payment_setup?: unknown } | undefined)?.payment_setup : null;
  return v === "hoa_connect" || v === "quickbooks_app_bills" || v === "quickbooks_bookkeeper_bills" || v === "other_system" ? v : null;
};

const ownerLinkSpec = (orgId: string, more: readonly string[] = []) => ({
  collection: "quickbooks_links",
  fields: [...new Set([...OWNER_LINK_FIELDS, ...more])],
  filter: { organization: { _eq: orgId }, status: { _neq: "frozen" } },
  sort: ["-date_created"],
  limit: 1,
});

/**
 * `readBatchWithLead`, with the owner of each record kind. Flag off: the same
 * read as `readBatchWithLead`, and `owners` is the lead for every kind.
 */
export async function readBatchWithOwners<K extends string>(
  batch: (specs: Record<string, any>) => Promise<Record<string, any[]>>,
  specs: { [P in K]?: any },
  orgId: string,
  /** As readBatchWithLead's: flag off, the leading link's row is returned with these. */
  linkFields?: readonly string[]
): Promise<{ read: Record<K, any[]> } & OwnersRead> {
  const legacy = async (fields?: readonly string[]) => {
    const r = await readBatchWithLead(batch, specs, orgId, fields);
    return { read: r.read, owners: legacyOwners(r.lead), lead: r.lead, link: r.link ?? null, setup: null };
  };
  if (!quickbooksPushOn()) return legacy(linkFields);
  const none = async () => ({ read: (await batch(specs)) as Record<K, any[]>, ...ownersFromRows(null, null) });
  if (!orgId || Date.now() < missingUntil) return none();
  // The flag on before Q.1's fields exist: today's lead lock, never "no lock".
  if (Date.now() < pushMissingUntil) return legacy(LEGACY_LINK_FIELDS);
  const withSetup = paymentOptionsOn();
  const extra = (setup: boolean) => ({
    [LEAD_KEY]: ownerLinkSpec(orgId, linkFields),
    ...(setup ? { [OWNER_SETUP_KEY]: { collection: "hoa_organizations", fields: ["id", "payment_setup"], filter: { id: { _eq: orgId } }, limit: 1 } } : {}),
  });
  for (const setup of withSetup ? [true, false] : [false]) {
    try {
      const { [LEAD_KEY]: link, [OWNER_SETUP_KEY]: org, ...read } = (await batch({ ...specs, ...extra(setup) })) as Record<string, any[]>;
      return { read: read as Record<K, any[]>, ...ownersFromRows((link?.[0] as Record<string, any>) ?? null, setup ? setupOf(org) : null) };
    } catch (e) {
      if (!schemaMissing(e)) throw e;
    }
  }
  // Either `quickbooks_links` is missing (the legacy read says so and remembers
  // it) or only the push fields are: then QuickBooks may still lead, and the
  // lock must hold as it does today.
  pushMissingUntil = Date.now() + MISSING_FOR_MS;
  return legacy(LEGACY_LINK_FIELDS);
}

/** The owners of a community's records, for a route with no batch of its own. */
export async function ownersFor(orgId: string): Promise<OwnersRead> {
  if (!quickbooksPushOn()) {
    const lead = await accountingLead(orgId);
    return { owners: legacyOwners(lead), lead, link: null, setup: null };
  }
  if (!orgId || Date.now() < missingUntil) return ownersFromRows(null, null);
  const legacy = async (): Promise<OwnersRead> => {
    const lead = await accountingLead(orgId);
    return { owners: legacyOwners(lead), lead, link: lead ? { mode: "quickbooks_leads", status: "live" } : null, setup: null };
  };
  if (Date.now() < pushMissingUntil) return legacy();
  let link: Record<string, any> | null;
  try {
    const spec = ownerLinkSpec(orgId);
    const rows = await getTypedDirectus().request(readItems("quickbooks_links" as never, { filter: spec.filter as never, fields: spec.fields as never, sort: spec.sort as never, limit: 1 }));
    link = (Array.isArray(rows) ? (rows[0] as Record<string, any>) : null) ?? null;
  } catch (e) {
    if (!schemaMissing(e)) throw e;
    // Only the push fields may be missing: today's lead lock, never "no lock".
    pushMissingUntil = Date.now() + MISSING_FOR_MS;
    return legacy();
  }
  let setup: PaymentSetup | null = null;
  if (paymentOptionsOn()) {
    try {
      setup = setupOf(await getTypedDirectus().request(readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: ["id", "payment_setup"] as never, limit: 1 })));
    } catch (e) {
      if (!schemaMissing(e)) throw e;
    }
  }
  return ownersFromRows(link, setup);
}

export const BOOKKEEPER_RECORDS_TEXT = "Your bookkeeper records these payments in QuickBooks.";
export const OTHER_SYSTEM_TEXT = "Bills and payments are kept in another system.";

const refuse = (reason: string, text: string): never => {
  throw createError({ statusCode: 409, statusMessage: text, message: text, data: { reason } });
};

/**
 * 409 unless the app owns this kind of record. Flag off: today's
 * `quickbooks_leads` refusal, whatever the kind.
 */
export function refuseNotOurs(owner: Owner, kind: RecordKind): void {
  if (owner === "app") return;
  if (!quickbooksPushOn()) refuseWhileQuickbooksLeads();
  if (owner === "other_system") refuse("other_system_leads", OTHER_SYSTEM_TEXT);
  if (kind === "offline_payment") refuse("bookkeeper_records", BOOKKEEPER_RECORDS_TEXT);
  refuseWhileQuickbooksLeads();
}

/** The guard for a route with no batch of its own. Flag off: `requireNoAccountingLead`. */
export async function requireOurs(orgId: string, kind: RecordKind): Promise<void> {
  if (!quickbooksPushOn()) return requireNoAccountingLead(orgId);
  const { owners } = await ownersFor(orgId);
  refuseNotOurs(owners[kind], kind);
}

/** The record kind a payment belongs to (§6 "by the payment"): online when it has no offline method. */
export function paymentKindOf(tx: { method?: unknown } | null | undefined): RecordKind {
  const m = tx?.method;
  if (m === "credit_memo") return "credit";
  return m == null || m === "" || m === "online" ? "online_payment" : "offline_payment";
}

/**
 * A payment copied from QuickBooks is changed only there: 409
 * `quickbooks_mirrored` (flag on only; with it off nothing new is read).
 */
export function refuseMirroredPayment(tx: { origin?: unknown; source?: unknown; stripe_payment_intent_id?: unknown } | null | undefined, link: { push_from?: string | null } | null): void {
  if (!quickbooksPushOn() || !tx) return;
  if (originOf(tx, link) === "quickbooks") refuse("quickbooks_mirrored", "This payment is a copy of a QuickBooks payment. Change it in QuickBooks.");
}

/**
 * What an owner's statement counts (spec-quickbooks-push.md §4.1): today's
 * `lead` boolean with the flag off, the `{ mode, link }` view with it on.
 * `onlineOn` is true until payment_options says which methods are on.
 */
export function ownerViewOf(r: Pick<OwnersRead, "lead" | "link">): OwnerViewInput {
  if (!quickbooksPushOn()) return r.lead;
  const l = r.link;
  const inForce = !!l && l.status !== "frozen" && l.status !== "confirming";
  return {
    mode: inForce ? (l!.mode === "app_leads" ? "app_leads" : "quickbooks_leads") : null,
    link: inForce ? { push_from: l!.push_from ?? null } : null,
    onlineOn: true,
  };
}

/** An allocation's payment, for `creditRowsFor` (flag on only: `origin` is a new field). */
export const ownerViewAllocFields = (): string[] =>
  quickbooksPushOn() ? ["transaction.id", "transaction.origin", "transaction.stripe_payment_intent_id", "transaction.received_on", "transaction.date_created"] : [];

/** A charge's QuickBooks fields, for `payableOnline` (flag on only). */
export const ownerViewChargeFields = (): string[] => (quickbooksPushOn() ? ["qbo_id", "origin"] : []);
