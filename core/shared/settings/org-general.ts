/**
 * Organization › General in the settings shape (docs/plan-ux-rollout.md W12.1):
 * grouped rows, each field group edited in its own sheet, switches inline.
 * Pure: the row summaries and the patch one group's sheet writes.
 */

export type OrgGeneralGroup = "identity" | "contact" | "address" | "fiscal";

export interface OrgGeneralForm {
  name: string;
  legal_name: string;
  type: string;
  email: string;
  phone: string;
  street_address: string;
  city: string;
  state: string;
  zip: string;
  fiscal_year_start_month: number;
}

/** The fields each sheet edits; a save writes only these. */
export const ORG_GENERAL_FIELDS: Record<OrgGeneralGroup, (keyof OrgGeneralForm)[]> = {
  identity: ["name", "legal_name", "type"],
  contact: ["email", "phone"],
  // The state is written by the law picker (spec-fund-routing §3.1).
  address: ["street_address", "city", "zip"],
  fiscal: ["fiscal_year_start_month"],
};

export const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

/** The form as the organization row holds it (blank strings, month 1 by default). */
export function orgGeneralForm(org: Record<string, any>): OrgGeneralForm {
  return {
    name: str(org.name),
    legal_name: str(org.legal_name),
    type: str(org.type),
    email: str(org.email),
    phone: str(org.phone),
    street_address: str(org.street_address),
    city: str(org.city),
    state: str(org.state),
    zip: str(org.zip),
    fiscal_year_start_month: Number(org.fiscal_year_start_month) || 1,
  };
}

const TYPE_LABEL: Record<string, string> = { residential: "Residential", commercial: "Commercial" };

/** One line per address: "12 Elm St, Springfield, IL 62704", or "" when none is on file. */
export function addressLine(f: Pick<OrgGeneralForm, "street_address" | "city" | "state" | "zip">): string {
  const cityState = [f.city.trim(), [f.state.trim(), f.zip.trim()].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [f.street_address.trim(), cityState].filter(Boolean).join(", ");
}

/** The meta line under each row: what is on file, or what is missing. */
export function orgGeneralSummary(group: OrgGeneralGroup, f: OrgGeneralForm): string {
  switch (group) {
    case "identity":
      return [f.legal_name.trim() || "No legal name", TYPE_LABEL[f.type] ?? "No property type"].join(" · ");
    case "contact":
      return [f.email.trim(), f.phone.trim()].filter(Boolean).join(" · ") || "No email or phone";
    case "address":
      return addressLine(f) || "No address";
    case "fiscal":
      return `Starts in ${MONTHS[(f.fiscal_year_start_month || 1) - 1] ?? "January"}`;
  }
}

/** The fields of one group that differ from the row on file. Empty when nothing changed. */
export function orgGeneralPatch(group: OrgGeneralGroup, f: OrgGeneralForm, org: Record<string, any>): Record<string, unknown> {
  const before = orgGeneralForm(org);
  const patch: Record<string, unknown> = {};
  for (const key of ORG_GENERAL_FIELDS[group]) {
    if (f[key] === before[key]) continue;
    // A blank property type is null in the schema, not "".
    patch[key] = key === "type" ? (f.type || null) : f[key];
  }
  return patch;
}
