/**
 * The law a community follows (docs/spec-fund-routing.md §3, Decided 11). Pure.
 *
 * One field decides the rules: `hoa_organizations.governing_law`
 * (`fl_718` / `fl_719` / `fl_720` / `other`, null = not set). The picker
 * (state + kind) writes it together with the existing `state`, `regime` and
 * `governing_statute`, so a community is never asked twice.
 *
 * - `pickerToFields` — picker → the fields to write (6.1b's PATCH route).
 * - `fieldsToPicker` — stored fields → the picker's starting values.
 * - `statuteUpdate` — whether the picker may overwrite `governing_statute`
 *   (only when empty or written by the picker before).
 * - `lawOf` — the field, else derived from `state` + `regime` **for display
 *   only** (`derived: true`). Rules read `rulesLawOf`, which is the field alone.
 * - `lawLabel` — "Florida · Condominium (Chapter 718)".
 * - `lawTurnsOn` — what each law turns on (§3.2), with citations.
 * - `presetSuggestionFor` — the late-fee preset the late fees card offers once.
 * - `reserveTransferLine` — the transfer sheet's line for Reserve → Operating.
 * - `developerStillInControl` — N-3: a Chapter 720 community that answered
 *   "not turned over"; payments are not offered to it until counsel says so.
 *
 * Not legal advice: the lines quote what the statute text says; the app never
 * tells a board it is compliant.
 */
import type { CollectionPreset } from "../billing/collection-rules";

export type GoverningLaw = "fl_718" | "fl_719" | "fl_720" | "other";
/** The picker's "kind"; the same values as `hoa_organizations.regime`. */
export type LawKind = "condominium" | "hoa" | "coop";

export const GOVERNING_LAWS: readonly GoverningLaw[] = ["fl_718", "fl_720", "fl_719", "other"];
export const LAW_KINDS: readonly LawKind[] = ["condominium", "hoa", "coop"];

export const KIND_LABELS: Record<LawKind, string> = {
  condominium: "Condominium",
  hoa: "Homeowners' association",
  coop: "Cooperative",
};

/** The 50 states and DC, by postal code: the picker's state menu. */
export const US_STATES: ReadonlyArray<{ code: string; name: string }> = [
  { code: "AL", name: "Alabama" },
  { code: "AK", name: "Alaska" },
  { code: "AZ", name: "Arizona" },
  { code: "AR", name: "Arkansas" },
  { code: "CA", name: "California" },
  { code: "CO", name: "Colorado" },
  { code: "CT", name: "Connecticut" },
  { code: "DE", name: "Delaware" },
  { code: "DC", name: "District of Columbia" },
  { code: "FL", name: "Florida" },
  { code: "GA", name: "Georgia" },
  { code: "HI", name: "Hawaii" },
  { code: "ID", name: "Idaho" },
  { code: "IL", name: "Illinois" },
  { code: "IN", name: "Indiana" },
  { code: "IA", name: "Iowa" },
  { code: "KS", name: "Kansas" },
  { code: "KY", name: "Kentucky" },
  { code: "LA", name: "Louisiana" },
  { code: "ME", name: "Maine" },
  { code: "MD", name: "Maryland" },
  { code: "MA", name: "Massachusetts" },
  { code: "MI", name: "Michigan" },
  { code: "MN", name: "Minnesota" },
  { code: "MS", name: "Mississippi" },
  { code: "MO", name: "Missouri" },
  { code: "MT", name: "Montana" },
  { code: "NE", name: "Nebraska" },
  { code: "NV", name: "Nevada" },
  { code: "NH", name: "New Hampshire" },
  { code: "NJ", name: "New Jersey" },
  { code: "NM", name: "New Mexico" },
  { code: "NY", name: "New York" },
  { code: "NC", name: "North Carolina" },
  { code: "ND", name: "North Dakota" },
  { code: "OH", name: "Ohio" },
  { code: "OK", name: "Oklahoma" },
  { code: "OR", name: "Oregon" },
  { code: "PA", name: "Pennsylvania" },
  { code: "RI", name: "Rhode Island" },
  { code: "SC", name: "South Carolina" },
  { code: "SD", name: "South Dakota" },
  { code: "TN", name: "Tennessee" },
  { code: "TX", name: "Texas" },
  { code: "UT", name: "Utah" },
  { code: "VT", name: "Vermont" },
  { code: "VA", name: "Virginia" },
  { code: "WA", name: "Washington" },
  { code: "WV", name: "West Virginia" },
  { code: "WI", name: "Wisconsin" },
  { code: "WY", name: "Wyoming" },
];

const STATE_NAMES = new Map(US_STATES.map((s) => [s.code, s.name]));

/** A state's postal code, upper-cased, or null when it is not one of `US_STATES`. */
export function stateCode(v: string | null | undefined): string | null {
  const code = String(v ?? "").trim().toUpperCase();
  return STATE_NAMES.has(code) ? code : null;
}

export function stateName(code: string | null | undefined): string | null {
  const c = stateCode(code);
  return c ? (STATE_NAMES.get(c) ?? null) : null;
}

const isKind = (v: unknown): v is LawKind => typeof v === "string" && (LAW_KINDS as readonly string[]).includes(v);
const isLaw = (v: unknown): v is GoverningLaw => typeof v === "string" && (GOVERNING_LAWS as readonly string[]).includes(v);

/** The Florida law for each kind, and the statute line the picker writes. */
const FLORIDA: Record<LawKind, { law: GoverningLaw; chapter: string; statute: string }> = {
  condominium: { law: "fl_718", chapter: "718", statute: "Fla. Stat. ch. 718" },
  hoa: { law: "fl_720", chapter: "720", statute: "Fla. Stat. ch. 720" },
  coop: { law: "fl_719", chapter: "719", statute: "Fla. Stat. ch. 719" },
};
const KIND_OF_FL_LAW: Partial<Record<GoverningLaw, LawKind>> = { fl_718: "condominium", fl_720: "hoa", fl_719: "coop" };

/** Every `governing_statute` the picker writes: one of these may be overwritten by the picker. */
export const PICKER_STATUTES: readonly string[] = Object.values(FLORIDA).map((f) => f.statute);

/** The law for a state and kind (both already valid). */
function lawFor(state: string, kind: LawKind): GoverningLaw {
  return state === "FL" ? FLORIDA[kind].law : "other";
}

/** The org fields the picker reads and writes. */
export interface LawFields {
  state?: string | null;
  regime?: string | null;
  governing_statute?: string | null;
  governing_law?: string | null;
  governing_law_detail?: Record<string, unknown> | null;
}

export interface PickerInput {
  state: string;
  kind: string;
  /** Chapter 720 only: "Has the developer turned over control?" Ignored for other laws. */
  turnedOver?: boolean | null;
}

/** What the picker writes. `governing_statute` goes through `statuteUpdate` before it is written. */
export interface PickerFields {
  state: string;
  regime: LawKind;
  governing_law: GoverningLaw;
  /** The statute line for this law; null for `other` (no line to write). */
  governing_statute: string | null;
  /**
   * `{ turned_over }` for Chapter 720 when answered, else `{}`. The route adds
   * `set_at` and `set_by` (spec §9).
   */
  governing_law_detail: { turned_over?: boolean };
}

export type PickerResult = { ok: true; fields: PickerFields } | { ok: false; reason: "unknown_state" | "unknown_kind" };

/** Picker (state + kind) → the fields to write. Refuses a state outside `US_STATES` or an unknown kind. */
export function pickerToFields(input: PickerInput): PickerResult {
  const state = stateCode(input.state);
  if (!state) return { ok: false, reason: "unknown_state" };
  if (!isKind(input.kind)) return { ok: false, reason: "unknown_kind" };
  const law = lawFor(state, input.kind);
  const detail: { turned_over?: boolean } = {};
  if (law === "fl_720" && typeof input.turnedOver === "boolean") detail.turned_over = input.turnedOver;
  return {
    ok: true,
    fields: {
      state,
      regime: input.kind,
      governing_law: law,
      governing_statute: state === "FL" ? FLORIDA[input.kind].statute : null,
      governing_law_detail: detail,
    },
  };
}

/** The picker's starting values from what is stored (the reverse of `pickerToFields`). */
export function fieldsToPicker(org: LawFields): { state: string | null; kind: LawKind | null; turnedOver: boolean | null } {
  const law = isLaw(org.governing_law) ? org.governing_law : null;
  const flKind = law ? KIND_OF_FL_LAW[law] : undefined;
  const turned = org.governing_law_detail?.turned_over;
  return {
    state: flKind ? "FL" : stateCode(org.state),
    kind: flKind ?? (isKind(org.regime) ? org.regime : null),
    turnedOver: law === "fl_720" && typeof turned === "boolean" ? turned : null,
  };
}

/**
 * Whether the picker may write `governing_statute`: only when it is empty or
 * holds a line the picker wrote before (a statute typed by the governing-
 * documents import is kept).
 */
export function statuteUpdate(current: string | null | undefined, next: string | null): { write: false } | { write: true; value: string | null } {
  const cur = (current ?? "").trim();
  if (cur && !PICKER_STATUTES.includes(cur)) return { write: false };
  if ((cur || null) === next) return { write: false };
  return { write: true, value: next };
}

/**
 * The law to show: the field, else derived from `state` + `regime`
 * (`derived: true`). Never read this for rules: rules read `rulesLawOf`.
 */
export function lawOf(org: LawFields): { law: GoverningLaw | null; derived: boolean } {
  if (isLaw(org.governing_law)) return { law: org.governing_law, derived: false };
  const state = stateCode(org.state);
  if (!state || !isKind(org.regime)) return { law: null, derived: false };
  return { law: lawFor(state, org.regime), derived: true };
}

/** The law rules follow: the field alone (spec §3.1, "Code reads only `governing_law` for rules"). */
export function rulesLawOf(org: LawFields): GoverningLaw | null {
  return isLaw(org.governing_law) ? org.governing_law : null;
}

/** "Florida · Condominium (Chapter 718)"; for `other`, "<State> · <kind>" from the org's `state` and `regime`. */
export function lawLabel(law: GoverningLaw | null | undefined, org: LawFields = {}): string {
  if (!law) return "Not set";
  const flKind = KIND_OF_FL_LAW[law];
  if (flKind) return `Florida · ${KIND_LABELS[flKind]} (Chapter ${FLORIDA[flKind].chapter})`;
  const name = stateName(org.state);
  const kind = isKind(org.regime) ? KIND_LABELS[org.regime] : null;
  if (name && kind) return `${name} · ${kind}`;
  return name ?? kind ?? "Another state";
}

/** A line the app shows, with the statute it quotes. */
export interface CitedLine {
  line: string;
  citation: string;
}

/** What one law turns on (spec §3.2). */
export interface LawRules {
  law: GoverningLaw | null;
  /** False for `fl_719`, `other` and null: no state rules are applied. */
  rulesApplied: boolean;
  /** The one line shown when no state rules are applied; null otherwise. */
  noRulesLine: string | null;
  /** A for every law (D-171): routed payouts where set up, else the guided sweep. */
  fundRoutingDefault: "routed_or_sweep";
  /** The two-payment switch (B) is not offered under any law (§2.3, §10). */
  twoPaymentSwitch: false;
  /** Restricted funds are paid first when the balance is short, for every law (D-173). */
  restrictedFirst: { on: true; citation: string | null };
  /** The transfer sheet's line for a Reserve → Operating transfer; the approval asks for a document. */
  reserveToOperating: (CitedLine & { needsDocument: true }) | null;
  /** 5.4's `funds` step's hint when no reserve fund exists. Never blocks (waivers exist). */
  reserveExpected: CitedLine | null;
  /** The late-fee preset the late fees card offers once, as a suggestion (D-178: never applied by itself). */
  lateFeePreset: CollectionPreset | null;
  /** The picker asks "Has the developer turned over control?" (Chapter 720). */
  asksTurnedOver: boolean;
  /** N-3's line, shown on the funds page when the answer is "No". */
  notTurnedOverLine: CitedLine | null;
}

const BASE: Omit<LawRules, "law"> = {
  rulesApplied: false,
  noRulesLine: null,
  fundRoutingDefault: "routed_or_sweep",
  twoPaymentSwitch: false,
  restrictedFirst: { on: true, citation: null },
  reserveToOperating: null,
  reserveExpected: null,
  lateFeePreset: null,
  asksTurnedOver: false,
  notTurnedOverLine: null,
};

/** What each law turns on (spec §3.2), with the statute each line cites. */
export function lawTurnsOn(law: GoverningLaw | null | undefined): LawRules {
  switch (law) {
    case "fl_718":
      return {
        ...BASE,
        law,
        rulesApplied: true,
        restrictedFirst: { on: true, citation: "§ 718.111(14)" },
        reserveToOperating: {
          line: "Using reserve money for anything else needs a majority of all voting interests first (§ 718.112(2)(f)3). Attach the vote.",
          citation: "§ 718.112(2)(f)3",
          needsDocument: true,
        },
        reserveExpected: {
          line: "Chapter 718 budgets must include reserve accounts (§ 718.112(2)(f)2.a).",
          citation: "§ 718.112(2)(f)2.a",
        },
        lateFeePreset: "fl_condo",
      };
    case "fl_720":
      return {
        ...BASE,
        law,
        rulesApplied: true,
        reserveToOperating: {
          line: "Using reserve money for anything else needs a majority vote at a meeting with a quorum first (§ 720.303(6)(h)). Attach the vote.",
          citation: "§ 720.303(6)(h)",
          needsDocument: true,
        },
        lateFeePreset: "fl_hoa",
        asksTurnedOver: true,
        notTurnedOverLine: {
          line: "Before the developer turns over control, reserve and operating money may not be kept together (§ 720.303(8)(a)). Online payments wait until this is checked.",
          citation: "§ 720.303(8)(a)",
        },
      };
    case "fl_719":
      return { ...BASE, law, noRulesLine: "We don't apply Chapter 719's rules yet." };
    case "other":
      return { ...BASE, law, noRulesLine: "We don't apply this state's rules yet." };
    default:
      return { ...BASE, law: null };
  }
}

/**
 * N-3 (Decided 2026-12-14): a Chapter 720 community whose developer has not
 * turned over control is not offered payments until counsel says routed
 * payouts are fine. Unanswered reads as not blocked.
 */
export function developerStillInControl(org: LawFields): boolean {
  return rulesLawOf(org) === "fl_720" && org.governing_law_detail?.turned_over === false;
}

/** The laws whose preset suggestion was already shown (`governing_law_detail.preset_suggested`). */
export function presetSuggestedFor(detail: LawFields["governing_law_detail"]): GoverningLaw[] {
  const v = detail?.preset_suggested;
  return Array.isArray(v) ? v.filter(isLaw) : [];
}

/**
 * The late-fee preset to suggest on the late fees card, or null. Shown once per
 * law and never applied by itself (D-178): none when the community already uses
 * it, or when this law's suggestion was already shown.
 */
export function presetSuggestionFor(org: LawFields & { collection_rules_preset?: string | null }): CollectionPreset | null {
  const law = rulesLawOf(org);
  const preset = lawTurnsOn(law).lateFeePreset;
  if (!law || !preset || org.collection_rules_preset === preset) return null;
  return presetSuggestedFor(org.governing_law_detail).includes(law) ? null : preset;
}

/** The transfer sheet's line when reserve money moves to Operating; null for every other move or law. */
export function reserveTransferLine(law: GoverningLaw | null | undefined, fromKind: string | null | undefined, toKind: string | null | undefined): CitedLine | null {
  if (fromKind !== "reserve" || toKind !== "operating") return null;
  return lawTurnsOn(law).reserveToOperating;
}
