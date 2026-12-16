/**
 * Who may manage a community's phone line, and one read of everything a call
 * needs (docs/spec-phone-line.md §6.1, §10.1).
 */
import type { H3Event } from "h3";
import { PHONE_ACCOUNT_FIELDS, type PhoneAccountRow } from "#core/server/utils/phone-account";
import { ORG_GATE_KEY, orgGateSpecs, rememberOrgGate } from "#core/server/utils/addons";
import { orgTimeZone, localIsoDate } from "#core/shared/org-timezone";
import { phoneAddonsOf } from "#core/shared/phone/addons";
import type { LineState, PhoneEntryRow } from "#core/shared/phone/types";
import type { BatchSpec } from "#core/server/utils/directus-graphql";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import type { ResolvedRoleContext } from "#core/server/utils/role-context";

// ---- The role gate ------------------------------------------------------------

/**
 * Every org route under `api/org/phone/` starts here (spec §10.1).
 *
 * One batch reads the caller's standing, the route's own `specs` and the
 * community's add-on row. An active admin (`context.hats.admin && context.active`)
 * passes. Everyone else, signed in or not, gets 404 "Not found" before any of
 * `specs`' rows leaves this function, so nobody learns the feature exists.
 *
 * The community's add-on row is remembered for the request, so
 * `requireAddon(event, orgId, key)` that follows costs no read. Call it only
 * after this, never before. Keys `rc_*`, `access_*` and `org_gate` are reserved.
 */
export async function requirePhoneAdmin<K extends string>(
  event: H3Event,
  orgId: string,
  specs: Record<K, BatchSpec> = {} as Record<K, BatchSpec>
): Promise<{ context: ResolvedRoleContext["context"]; rows: Record<K, any[]> }> {
  const read = await getRoleContextWith(event, String(orgId), { ...orgGateSpecs(String(orgId)), ...specs } as Record<K | typeof ORG_GATE_KEY, BatchSpec>);
  const { context } = read;
  if (!(context?.hats?.admin && context.active)) throw createError({ statusCode: 404, statusMessage: "Not found" });
  const rows = read.rows as Record<string, any[]>;
  if (rows?.[ORG_GATE_KEY]?.[0]) rememberOrgGate(event, String(orgId), rows);
  return { context, rows: Object.fromEntries(Object.keys(specs).map((k) => [k, rows?.[k] ?? []])) as Record<K, any[]> };
}

// ---- The line, read once ---------------------------------------------------------

/** What `loadLine` reads of `phone_lines` (every field of the row except the audit stamps). */
export const PHONE_LINE_FIELDS = [
  "id",
  "state",
  "state_changed_at",
  "phone_number",
  "twilio_number_sid",
  "greeting_text",
  "after_hours_text",
  "quiet_hours_enabled",
  "quiet_start",
  "quiet_end",
  "show_on_site",
  "voice",
  "audio",
  "purchased_by",
  "purchased_at",
] as const;

export interface PhoneLineRow {
  id: string;
  /** The community's id. */
  organization: string;
  state: LineState;
  state_changed_at?: string | null;
  phone_number?: string | null;
  twilio_number_sid?: string | null;
  greeting_text?: string | null;
  after_hours_text?: string | null;
  quiet_hours_enabled?: boolean | null;
  quiet_start?: string | null;
  quiet_end?: string | null;
  show_on_site?: boolean | null;
  voice: string;
  audio?: Record<string, any> | null;
  purchased_by?: string | null;
  purchased_at?: string | null;
}

export interface LoadedLine {
  line: PhoneLineRow;
  org: { id: string; name: string; slug: string | null; timezone: string | null; active_addons: unknown; is_demo: boolean };
  /** The community's phone account, without its sealed token. Null if it has none. */
  account: PhoneAccountRow | null;
  /** Active choices only (all of them with `includeInactive`), unordered: use `resolveMenu`. */
  entries: PhoneEntryRow[];
  addons: { phone_line: boolean; phone_voice: boolean };
  /** The community's IANA zone. */
  timeZone: string;
  /** The community's date, `YYYY-MM-DD`. */
  today: string;
}

const ENTRY_FIELDS = ["id", "menu_key", "label", "target_kind", "board_title", "member", "number", "active", "date_created"] as const;

const idOf = (v: unknown): string => (v && typeof v === "object" ? String((v as { id?: unknown }).id ?? "") : v ? String(v) : "");

/**
 * The line, its community, its phone account and its choices in ONE batch
 * (spec §6.1). Null when there is no such line, or when it does not belong to
 * the account that was asked to speak for it (see below): to a caller that is
 * "not in service".
 *
 * The account is matched to the line, so a request for another community's
 * line comes back null, never mixed:
 *  - `opts.account`: the row the signature check already read (webhooks). It
 *    is used as it is if `account.organization` is the line's community;
 *    otherwise the result is null.
 *  - `opts.orgId`: an org route's community; the line must be that community's,
 *    and the account is read in the same batch.
 *  - neither: the account is read once the line is known (one more read).
 *
 * Directus read failures throw.
 */
export async function loadLine(
  lineId: string,
  opts: { account?: PhoneAccountRow | null; orgId?: string; includeInactive?: boolean } = {}
): Promise<LoadedLine | null> {
  if (!lineId || typeof lineId !== "string") return null;
  const orgId = opts.account?.organization ?? opts.orgId ?? null;
  const batch = await readItemsBatch({
    line: {
      collection: "phone_lines",
      filter: { id: { _eq: lineId }, ...(orgId ? { organization: { _eq: orgId } } : {}) },
      fields: [...PHONE_LINE_FIELDS, "organization.id", "organization.name", "organization.slug", "organization.timezone", "organization.active_addons", "organization.is_demo"],
      limit: 1,
    },
    entries: {
      collection: "phone_directory_entries",
      filter: { line: { _eq: lineId }, ...(opts.includeInactive ? {} : { active: { _eq: true } }) },
      fields: [...ENTRY_FIELDS],
      limit: -1,
    },
    ...(orgId && !opts.account
      ? { account: { collection: "phone_accounts", filter: { organization: { _eq: orgId } }, fields: [...PHONE_ACCOUNT_FIELDS], limit: 1 } }
      : {}),
  } as Record<string, BatchSpec>);

  const raw = batch.line?.[0];
  if (!raw) return null;
  const org = raw.organization && typeof raw.organization === "object" ? raw.organization : { id: idOf(raw.organization) };
  const lineOrg = idOf(org);
  if (!lineOrg) return null;
  if (opts.account && String(opts.account.organization) !== lineOrg) return null;
  if (opts.orgId && opts.orgId !== lineOrg) return null;

  let account: PhoneAccountRow | null = opts.account ?? (batch.account?.[0] as PhoneAccountRow | undefined) ?? null;
  if (!opts.account && !orgId) {
    const more = await readItemsBatch({
      account: { collection: "phone_accounts", filter: { organization: { _eq: lineOrg } }, fields: [...PHONE_ACCOUNT_FIELDS], limit: 1 },
    } as Record<string, BatchSpec>);
    account = (more.account?.[0] as PhoneAccountRow | undefined) ?? null;
  }
  const zone = orgTimeZone(org);
  return {
    line: { ...raw, organization: lineOrg } as PhoneLineRow,
    org: {
      id: lineOrg,
      name: String(org.name ?? ""),
      slug: org.slug ?? null,
      timezone: org.timezone ?? null,
      active_addons: org.active_addons ?? null,
      is_demo: org.is_demo === true,
    },
    account,
    entries: (batch.entries ?? []) as PhoneEntryRow[],
    addons: phoneAddonsOf(org.active_addons),
    timeZone: zone,
    today: localIsoDate(zone, new Date()),
  };
}
