/**
 * Words for a resident's profile change on `admin/approvals`
 * (docs/plan-ux-rollout.md W6.2): who, what changed ("Mailing address →
 * 12 Elm St"), and the value on file now where the request carries it.
 *
 * The request rows come from GET /api/org/change-requests?scope=pending: the
 * member (with the name, phone and mailing address on file) and the payload.
 */
import { vehicleName } from "#core/shared/spaces/vehicles";
import { leaseRequestLine } from "#core/shared/units/lease-requests";

export interface ChangeRequestRow {
  id: string;
  kind: string;
  action?: string | null;
  payload?: Record<string, any> | null;
  note?: string | null;
  date_created?: string | null;
  member?: {
    first_name?: string | null;
    last_name?: string | null;
    phone?: string | null;
    mailing_address?: Record<string, any> | null;
  } | null;
}

const KIND_LABEL: Record<string, string> = {
  name: "Name",
  contact: "Phone",
  mailing_address: "Mailing address",
  vehicle: "Vehicle",
  pet: "Pet",
  lease: "Lease",
};

const join = (parts: unknown[], sep = " ") => parts.filter((p) => p != null && String(p).trim() !== "").join(sep);

export const memberName = (r: ChangeRequestRow): string => join([r.member?.first_name, r.member?.last_name]) || "A resident";

export function addressLine(a: Record<string, any> | null | undefined): string {
  if (!a) return "";
  return join([a.line1, a.line2, join([a.city, a.state], ", "), a.zip], " · ");
}

// A vehicle request's spot: the space chosen (its label kept on the request
// when it was filed), "no space" when it clears one.
const spotOf = (p: Record<string, any>): string =>
  p.space_label ? ` · ${p.space_label}` : "space" in p && p.space == null ? " · no space" : "";

/** What the change is about: "Mailing address", "Add vehicle", "Remove pet", "Lease". */
export function changeLabel(r: ChangeRequestRow): string {
  const kind = KIND_LABEL[r.kind] ?? r.kind;
  if (r.kind === "vehicle" || r.kind === "pet") {
    if (r.action === "create") return `Add ${kind.toLowerCase()}`;
    if (r.action === "delete") return `Remove ${kind.toLowerCase()}`;
  }
  return kind;
}

/** The value asked for. */
export function proposedValue(r: ChangeRequestRow): string {
  const p = r.payload || {};
  if (r.kind === "name") return join([p.first_name, p.last_name]) || "—";
  if (r.kind === "contact") return p.phone || "—";
  if (r.kind === "mailing_address") return addressLine(p.mailing_address) || "—";
  if (r.kind === "vehicle") {
    if (r.action === "delete") return vehicleName(p) || "This vehicle";
    return `${vehicleName(p)}${p.license_plate ? " · " + p.license_plate : ""}${spotOf(p)}${p.unit_number ? " · Unit " + p.unit_number : ""}`;
  }
  if (r.kind === "pet") {
    if (r.action === "delete") return p.name || "This pet";
    return `${p.name || ""}${p.type ? " (" + p.type + ")" : ""}${p.breed ? " · " + p.breed : ""}${p.unit_number ? " · Unit " + p.unit_number : ""}`;
  }
  if (r.kind === "lease") return leaseRequestLine(p);
  return r.kind;
}

/** What is on file now, for the kinds that change the member's own fields. Null when unknown. */
export function currentValue(r: ChangeRequestRow): string | null {
  const m = r.member;
  if (!m) return null;
  if (r.kind === "name") return join([m.first_name, m.last_name]) || null;
  if (r.kind === "contact") return m.phone || null;
  if (r.kind === "mailing_address") return addressLine(m.mailing_address) || null;
  return null;
}

/** One line for a row: "Mailing address → 12 Elm St · Springfield, IL". */
export function changeLine(r: ChangeRequestRow): string {
  if (r.action === "delete") return `${changeLabel(r)}: ${proposedValue(r)}`;
  if (r.kind === "lease") return `Lease: ${proposedValue(r)}`;
  return `${changeLabel(r)} → ${proposedValue(r)}`;
}
