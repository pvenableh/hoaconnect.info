/**
 * The one registry of email merge tags. Server (email-merge.ts) and client
 * (useEmailSystem.ts) both derive from this list, so they cannot drift.
 *
 * - `sample` is what the preview shows (org_* tags are overridden by the real
 *   organization where it has a value; see SAMPLE_MERGE_VALUES).
 * - `fallback` is used when a recipient's value is empty and the tag has no
 *   inline fallback: `{{first_name|friend}}` beats the default.
 */
export type MergeFieldGroup = "Resident" | "Unit" | "Vehicle" | "Pet" | "Organization";

export interface MergeFieldDef {
  key: string;
  label: string;
  group: MergeFieldGroup;
  sample: string;
  fallback: string;
}

export const MERGE_FIELD_REGISTRY: readonly MergeFieldDef[] = [
  // Resident
  { key: "first_name", label: "First name", group: "Resident", sample: "Jordan", fallback: "neighbor" },
  { key: "last_name", label: "Last name", group: "Resident", sample: "Rivera", fallback: "" },
  { key: "full_name", label: "Full name", group: "Resident", sample: "Jordan Rivera", fallback: "neighbor" },
  { key: "email", label: "Email", group: "Resident", sample: "jordan.rivera@example.com", fallback: "" },
  { key: "phone", label: "Phone", group: "Resident", sample: "(555) 123-4567", fallback: "" },
  { key: "member_type", label: "Owner/Tenant", group: "Resident", sample: "owner", fallback: "" },
  { key: "company", label: "Company", group: "Resident", sample: "", fallback: "" },
  { key: "outstanding_balance", label: "Balance due", group: "Resident", sample: "$125.00", fallback: "" },
  { key: "payment_status", label: "Payment status", group: "Resident", sample: "current", fallback: "" },
  { key: "last_payment_amount", label: "Last payment", group: "Resident", sample: "$350.00", fallback: "" },
  { key: "last_payment_date", label: "Last payment date", group: "Resident", sample: "Mar 1, 2026", fallback: "" },
  { key: "ways_to_pay", label: "Ways to pay", group: "Resident", sample: "Send $350.00:<br />Zelle to dues@example.org, memo “Unit 12B”", fallback: "" },
  // Unit
  { key: "unit", label: "Unit #", group: "Unit", sample: "12B", fallback: "" },
  { key: "unit_number", label: "Unit number (same as Unit #)", group: "Unit", sample: "12B", fallback: "" },
  // Vehicle (first/primary)
  { key: "vehicle", label: "Vehicle (year make model)", group: "Vehicle", sample: "2022 Toyota RAV4", fallback: "" },
  { key: "license_plate", label: "License plate", group: "Vehicle", sample: "7ABC123", fallback: "" },
  { key: "parking_spot", label: "Parking space", group: "Vehicle", sample: "P-14", fallback: "" },
  // Pet (first)
  { key: "pet", label: "Pet name", group: "Pet", sample: "Biscuit", fallback: "" },
  { key: "pet_type", label: "Pet type", group: "Pet", sample: "dog", fallback: "" },
  // Organization
  { key: "org_name", label: "Organization name", group: "Organization", sample: "Your HOA", fallback: "" },
  { key: "org_legal_name", label: "Legal name", group: "Organization", sample: "", fallback: "" },
  { key: "org_address", label: "Address", group: "Organization", sample: "", fallback: "" },
  { key: "org_email", label: "Org email", group: "Organization", sample: "", fallback: "" },
  { key: "org_phone", label: "Org phone", group: "Organization", sample: "", fallback: "" },
];

export const MERGE_FIELD_BY_KEY: ReadonlyMap<string, MergeFieldDef> = new Map(
  MERGE_FIELD_REGISTRY.map((f) => [f.key, f]),
);

/** Tags grouped for pickers, in registry order. */
export function mergeFieldGroups(): Array<{
  group: MergeFieldGroup;
  fields: Array<{ token: string; label: string }>;
}> {
  const out: Array<{ group: MergeFieldGroup; fields: Array<{ token: string; label: string }> }> = [];
  for (const f of MERGE_FIELD_REGISTRY) {
    let g = out.find((x) => x.group === f.group);
    if (!g) out.push((g = { group: f.group, fields: [] }));
    g.fields.push({ token: f.key, label: f.label });
  }
  return out;
}

export type SalutationEmailType = "basic" | "alert" | "newsletter" | "announcement" | "reminder" | "notice";

/** Default sign-off per email type. Defined once; server and client import it. */
export const defaultSalutations: Record<SalutationEmailType, string> = {
  basic: "Best regards",
  alert: "Sincerely",
  newsletter: "Warm regards",
  announcement: "Sincerely",
  reminder: "Thank you",
  notice: "Respectfully",
};

/** Matches `{{tag}}` and `{{tag|fallback}}` (case-insensitive, optional inner spaces). */
export const MERGE_TAG_RE = /\{\{\s*([a-z0-9_]+)\s*(?:\|([^{}]*))?\}\}/gi;

const QUOTED_FALLBACK_RE = /^("|'|&quot;|&#39;|“|‘)([\s\S]*)("|'|&quot;|&#39;|”|’)$/;
const CLOSING_QUOTE: Record<string, string> = { "“": "”", "‘": "’" };

/**
 * The words after `|`, with one pair of quotes around them dropped (`{{unit|"your
 * home"}}` reads the same as `{{unit|your home}}`, as in Earnest). Null = the tag has
 * no fallback. An empty string is only ever a deliberate `{{tag|""}}`: a bare
 * `{{tag|}}` counts as no fallback, so the registry's default still applies.
 */
export function inlineFallback(raw: string | undefined): string | null {
  const text = raw?.trim();
  if (!text) return null;
  const q = QUOTED_FALLBACK_RE.exec(text);
  return q && q[3] === (CLOSING_QUOTE[q[1]!] ?? q[1]) ? q[2]!.trim() : text;
}

/**
 * Tag names in `text` that are not in the registry (lower-cased, de-duplicated,
 * in order of appearance). Pure, so the composer and the server share it.
 */
export function findUnknownTags(text: string): string[] {
  if (!text) return [];
  const found: string[] = [];
  for (const m of text.matchAll(MERGE_TAG_RE)) {
    const key = m[1]!.toLowerCase();
    if (!MERGE_FIELD_BY_KEY.has(key) && !found.includes(key)) found.push(key);
  }
  return found;
}
