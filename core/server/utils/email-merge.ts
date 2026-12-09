/**
 * Phase 9 (Stage B) — dynamic merge fields for the Communications system.
 *
 * A small registry of `{{token}}` merge fields resolved per recipient at send
 * time. Resident/unit/org fields plus the first vehicle/pet and parking spot.
 *
 * - MERGE_FIELDS: catalog used by the composer's "Insert field" menu.
 * - resolveMergeFields(member, org): per-recipient values map.
 * - applyMergeFields(html, values): substitute {{token}} / {{token|fallback}}.
 * - findUnknownTags(text): tags not in the shared registry.
 * - SAMPLE_MERGE_VALUES(org): realistic sample values for preview.
 */
import type { HoaMember, HoaOrganization } from "#core/types/directus";
import { MERGE_FIELD_BY_KEY, MERGE_FIELD_REGISTRY, type MergeFieldGroup } from "#core/shared/email/merge-fields";
import { residencyFor } from "#core/shared/members/residency";
import { vehicleName, vehicleSpotLabel, withVehicleSpace } from "#core/shared/spaces/vehicles";

export interface MergeField {
  token: string;
  label: string;
  group: MergeFieldGroup;
}

/** Catalog for the composer's "Insert field" menu, derived from the shared registry. */
export const MERGE_FIELDS: MergeField[] = MERGE_FIELD_REGISTRY.map((f) => ({
  token: f.key,
  label: f.label,
  group: f.group,
}));

type Resolved = Record<string, string>;

function money(v: number | null | undefined): string {
  if (v == null) return "";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v);
}

function dateStr(v: string | null | undefined): string {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

function orgAddress(org: Partial<HoaOrganization>): string {
  return [org.street_address, org.city, org.state, org.zip].filter(Boolean).join(", ");
}

/**
 * Build the per-recipient merge values. `member` should be fetched with
 * units.unit_id.unit_number, vehicles.*, and pets.* populated.
 */
export function resolveMergeFields(
  member: any,
  org: Partial<HoaOrganization>
): Resolved {
  const firstName = member?.first_name || "";
  const lastName = member?.last_name || "";

  const primaryUnit =
    member?.units?.find((u: any) => u?.is_primary_unit) || member?.units?.[0];
  const unitNumber =
    primaryUnit?.unit_id?.unit_number || primaryUnit?.unit_id || "";

  const vehicle = member?.vehicles?.[0];
  const vehicleLabel = vehicle
    ? vehicleName(vehicle)
    : "";

  const pet = member?.pets?.[0];

  return {
    first_name: firstName,
    last_name: lastName,
    full_name: `${firstName} ${lastName}`.trim(),
    email: member?.email || "",
    phone: member?.phone || "",
    // Resolved, not read raw: residency lives on the unit link first and falls
    // back to hoa_members.member_type. A caller that fetched the `units` alias
    // (send.post.ts and sendEmailJob both do) gets the link's answer here; one
    // that did not still gets the member's, unchanged.
    member_type: residencyFor(member) || "",
    company: member?.company || "",
    outstanding_balance: money(member?.outstanding_balance),
    payment_status: member?.payment_status || "",
    last_payment_amount: money(member?.last_payment_amount),
    last_payment_date: dateStr(member?.last_payment_date),

    unit: String(unitNumber || ""),
    unit_number: String(unitNumber || ""),

    vehicle: vehicleLabel,
    license_plate: vehicle?.license_plate || "",
    // The token keeps its name (templates use it) and reads the vehicle's
    // space, while that space is its unit's.
    parking_spot: vehicleSpotLabel(withVehicleSpace(vehicle ?? {})) ?? "",

    pet: pet?.name || "",
    pet_type: pet?.type || "",

    org_name: org?.name || "",
    org_legal_name: org?.legal_name || "",
    org_address: orgAddress(org),
    org_email: org?.email || "",
    org_phone: org?.phone || "",
  };
}

const TAG_RE = /\{\{\s*([a-z0-9_]+)\s*(?:\|([^{}]*))?\}\}/gi;

/**
 * Replace every {{tag}} or {{tag|fallback}} (case-insensitive, optional inner
 * whitespace). An empty or missing value uses the inline fallback, else the
 * tag's registry fallback, else "". Unknown tags are left as written so typos
 * stay visible (see findUnknownTags).
 */
export function applyMergeFields(input: string, values: Resolved): string {
  if (!input) return input;
  return input.replace(TAG_RE, (match, token: string, inline?: string) => {
    const key = token.toLowerCase();
    if (!MERGE_FIELD_BY_KEY.has(key) && !(key in values)) return match;
    const value = values[key];
    if (value != null && value !== "") return value;
    const inlineFallback = inline?.trim();
    if (inlineFallback) return inlineFallback;
    return MERGE_FIELD_BY_KEY.get(key)?.fallback ?? "";
  });
}

/**
 * Tag names in `text` that are not in the registry (lower-cased, de-duplicated,
 * in order of appearance). Use to warn before sending.
 */
export function findUnknownTags(text: string): string[] {
  if (!text) return [];
  const found: string[] = [];
  for (const m of text.matchAll(TAG_RE)) {
    const key = m[1]!.toLowerCase();
    if (!MERGE_FIELD_BY_KEY.has(key) && !found.includes(key)) found.push(key);
  }
  return found;
}

/**
 * Sample values for the preview (no real recipient). Registry samples, with
 * org tags taken from the real organization.
 */
export function SAMPLE_MERGE_VALUES(org: Partial<HoaOrganization>): Resolved {
  const out: Resolved = {};
  for (const f of MERGE_FIELD_REGISTRY) out[f.key] = f.sample;
  out.org_name = org?.name || out.org_name!;
  out.org_legal_name = org?.legal_name || "";
  out.org_address = orgAddress(org);
  out.org_email = org?.email || "";
  out.org_phone = org?.phone || "";
  return out;
}
