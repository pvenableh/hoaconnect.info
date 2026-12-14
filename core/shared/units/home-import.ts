/**
 * Import homes and owners from a file (package 5.1,
 * docs/spec-payments-onboarding.md §2). Pure: a file arrives as headers and
 * rows of text (the CSV reader or xlsx-read.ts), the community as it is now as
 * `ImportExisting`, and `planHomeImport` answers what would be made, what
 * differs and what is wrong. The preview shows that answer and the write route
 * runs this same function on the same file (rule 3).
 *
 * Nothing here invites or mails anyone: an import makes rows only.
 */
import { EMAIL_RE, splitName } from "../members/bulk-members";
import { parseMoney, parseStatementDate } from "../bank/statement-import";
import { votingWeightInput } from "../decisions/weighting";
import { homeKey } from "../money/paid-ahead";
import { MAX_UNIT_NUMBER_LENGTH } from "./bulk-units";

export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_BYTES = 4 * 1024 * 1024;

// ── Columns ─────────────────────────────────────────────────────────────────

export type Slot = 1 | 2 | 3;
export type ImportField =
  | "unit" | "account" | "address1" | "address2" | "city" | "state" | "zip"
  | "owner1" | "owner2" | "owner3" | "email1" | "email2" | "email3" | "phone1" | "phone2" | "phone3"
  | "contact1" | "contact2" | "contactCity" | "contactState" | "contactZip"
  | "ownedSince" | "duesRate" | "percentInterest" | "balance" | `balance:${string}` | "fees" | "custom";

export type ColumnMap = Record<string, ImportField | null>;

/** Each field's name on the column screen and the headers it is recognised by. */
export const FIELDS: ReadonlyArray<{ field: ImportField; label: string; aliases: readonly string[] }> = [
  { field: "unit", label: "Unit number", aliases: ["Unit Number", "Unit", "Unit #", "Home", "Lot", "Apt"] },
  { field: "account", label: "Account number", aliases: ["Unit title/Account Number (if applicable)", "Account Number", "Account"] },
  { field: "address1", label: "Street address", aliases: ["Unit Address One", "Address", "Street"] },
  { field: "address2", label: "Address line 2", aliases: ["Unit Address Two"] },
  { field: "city", label: "City", aliases: ["Unit City"] },
  { field: "state", label: "State", aliases: ["Unit State"] },
  { field: "zip", label: "ZIP", aliases: ["Unit Zip"] },
  { field: "owner1", label: "Owner name", aliases: ["Owner One Name", "Owner", "Owner 1", "Owner 1 Name"] },
  { field: "owner2", label: "Second owner", aliases: ["Owner Two Name", "Owner 2", "Owner 2 Name"] },
  { field: "owner3", label: "Third owner", aliases: ["Joint Ownership/Trust/Owner 3 Name", "Owner 3", "Owner 3 Name"] },
  { field: "email1", label: "Owner email", aliases: ["Owner 1 Email", "Owner One Email", "Email"] },
  { field: "email2", label: "Second owner's email", aliases: ["Owner 2 Email", "Owner Two Email"] },
  { field: "email3", label: "Third owner's email", aliases: ["Joint Ownership/Trust/Owner 3 Email", "Owner 3 Email"] },
  { field: "phone1", label: "Owner phone", aliases: ["Owner 1 Phone", "Owner One Phone", "Phone"] },
  { field: "phone2", label: "Second owner's phone", aliases: ["Owner 2 Phone", "Owner Two Phone"] },
  { field: "phone3", label: "Third owner's phone", aliases: ["Joint Ownership/Trust/Owner 3 Phone", "Owner 3 Phone"] },
  { field: "contact1", label: "Mailing address", aliases: ["Contact Address One", "Mailing Address", "Mailing Address One"] },
  { field: "contact2", label: "Mailing address line 2", aliases: ["Contact Address Two", "Mailing Address Two"] },
  { field: "contactCity", label: "Mailing city", aliases: ["Contact Address City", "Mailing City"] },
  { field: "contactState", label: "Mailing state", aliases: ["Contract Address State", "Contact Address State", "Mailing State"] },
  { field: "contactZip", label: "Mailing ZIP", aliases: ["Contact Address Zip", "Mailing Zip"] },
  { field: "ownedSince", label: "Owned since", aliases: ["Owned Since", "Owner Since", "Purchase Date", "Start Date"] },
  { field: "duesRate", label: "Monthly dues", aliases: ["Dues", "Monthly Dues", "Dues Rate"] },
  { field: "percentInterest", label: "Percentage interest", aliases: ["Percentage Interest", "Percent Interest", "Share"] },
  { field: "balance", label: "Balance (operating)", aliases: ["Balance"] },
  { field: "fees", label: "Fees owed", aliases: ["Fees Owed", "Fees"] },
  { field: "custom", label: "Custom (not imported)", aliases: ["Custom Field"] },
];

/** A header as it is matched: lowercase, no punctuation, single spaces. */
export const headerKey = (h: string) =>
  String(h ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const BY_HEADER = new Map(FIELDS.flatMap((f) => f.aliases.map((a) => [headerKey(a), f.field] as const)));

/** A template's note pasted into a header cell (PayHOA's column Y): long and naming no field. */
export const isNoteHeader = (h: string) => h.trim().length > 80 && !BY_HEADER.has(headerKey(h));

export function guessField(header: string): ImportField | null {
  const key = headerKey(header);
  const hit = BY_HEADER.get(key);
  if (hit) return hit;
  const fund = /^\s*balance[\s:-]+(.+)$/i.exec(header);
  return fund ? `balance:${fund[1]!.trim()}` : null;
}

export const REQUIRED_FIELDS: readonly ImportField[] = ["unit", "owner1"];

/** The map for a file's headers: the remembered choice first, then the name. */
export function guessMap(headers: string[], remembered?: ColumnMap | null): { map: ColumnMap; missing: ImportField[] } {
  const map: ColumnMap = {};
  for (const header of headers) {
    if (!header.trim()) continue;
    map[header] = remembered && header in remembered ? remembered[header]! : guessField(header);
  }
  const found = new Set(Object.values(map));
  return { map, missing: REQUIRED_FIELDS.filter((f) => !found.has(f)) };
}

// ── Shapes ──────────────────────────────────────────────────────────────────

export interface ImportFile {
  headers: string[];
  rows: string[][];
  /** The spreadsheet row number of the header row (1 by default). */
  headerLine?: number;
}

export interface Address {
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
}

export interface ExistingOwner {
  linkId: string;
  memberId: string;
  first: string;
  last: string;
  company: string;
  email: string | null;
  phone: string | null;
  mailing: Address | null;
  startDate: string | null;
  endDate: string | null;
  primary: boolean;
  hasLogin: boolean;
  /** The link's kind; a tenant's or a representative's is not an owner's. */
  type: "owner" | "tenant" | "representative";
}

export interface ExistingHome {
  unitId: string;
  unitNumber: string;
  accountNumber: string | null;
  address: Address | null;
  duesRate: number | null;
  votingWeight: number | null;
  status: string;
  /** Every link on the home, ended ones too. */
  owners: ExistingOwner[];
}

export interface ExistingMember {
  memberId: string;
  first: string;
  last: string;
  company: string;
  email: string | null;
  phone: string | null;
  mailing: Address | null;
  status: string;
  hasLogin: boolean;
}

export interface ImportExisting {
  homes: ExistingHome[];
  /** Every member of the community, with or without a home. */
  members: ExistingMember[];
}

export interface ImportOptions {
  today: string;
  /** The books' start date, when the books are open. */
  startDate: string | null;
  funds: Array<{ id: string; name: string; operating?: boolean; closed?: boolean }>;
  /** The community keeps past years, so an owner with no start date sees none of them. */
  hasPastYears?: boolean;
  /** QuickBooks leads the money: dues are not written. */
  duesLocked?: boolean;
  /** The balance lines the newest finished import already holds (`balancesKey`). */
  knownBalances?: string | null;
}

export interface FieldChange {
  id: string;
  field: string;
  label: string;
  from: string | null;
  to: string | null;
  /** Ticked: true for filling a blank, false where the app already has a value. */
  apply: boolean;
}

export interface Problem {
  code: string;
  words: string;
}

export interface PlannedOwner {
  slot: Slot;
  action: "create" | "same" | "change" | "match_other_home";
  memberId: string | null;
  /** For a member this import makes: "<line>:<slot>" of the row that makes them. */
  key: string | null;
  linkId: string | null;
  name: string;
  email: string | null;
  changes: FieldChange[];
  startDate: string | null;
  /** The new member's fields (action "create" only). */
  create: NewMember | null;
  primary: boolean;
}

export interface NewMember {
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  email: string | null;
  phone: string | null;
  mailing_address: Address | null;
}

export interface PlannedUnit {
  action: "create" | "same" | "change";
  unitId: string | null;
  changes: FieldChange[];
  create: NewUnit | null;
}

export interface NewUnit {
  unit_number: string;
  account_number: string | null;
  address: Address | null;
  dues_rate: number | null;
  voting_weight: number | null;
}

export interface BalanceLine {
  fundId: string | null;
  fundName: string;
  cents: number;
  feesCents: number;
}

export interface PlannedHome {
  line: number;
  unitKey: string;
  unitNumber: string;
  unit: PlannedUnit;
  owners: PlannedOwner[];
  notInFile: Array<{ memberId: string; name: string }>;
  balances: BalanceLine[];
  problems: Problem[];
  warnings: Problem[];
}

export interface ImportCounts {
  homesNew: number;
  homesSame: number;
  homesChanged: number;
  ownersNew: number;
  ownersSame: number;
  ownersChanged: number;
  rowsWithProblems: number;
}

export interface ImportPlan {
  homes: PlannedHome[];
  homesNotInFile: Array<{ unitId: string; unitNumber: string; owners: string[] }>;
  ignoredColumns: Array<{ header: string; sample: string[] }>;
  counts: ImportCounts;
  /** The file's balances differ from the newest import's: worth keeping even if nothing else is new. */
  newBalances: boolean;
  /** sha-256 of the plan, set by the server: the write refuses if it differs. */
  fingerprint: string;
}

// ── Cells ───────────────────────────────────────────────────────────────────

const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
const VACANT = /^(vacant|none)$/i;
const COMPANY = /\b(llc|inc|trust|estate|corp|company)\b|&/i;

/** "Mary Ann Smith", "Smith, Mary" or a company kept whole (D-153). */
export function ownerName(cell: string): { first: string; last: string; company: string } {
  const full = clean(cell);
  if (COMPANY.test(full.replace(/\./g, ""))) return { first: "", last: "", company: full };
  const comma = full.split(",").map((s) => s.trim());
  if (comma.length === 2 && comma[0] && comma[1]) return { first: comma[1], last: comma[0], company: "" };
  const { firstName, lastName } = splitName(full);
  return { first: firstName, last: lastName, company: "" };
}

export const displayName = (p: { first: string; last: string; company: string }) =>
  [p.first, p.last].filter(Boolean).join(" ") || p.company || "An owner";

const nameKey = (p: { first: string; last: string; company: string }) =>
  headerKey([p.first, p.last].filter(Boolean).join(" ") || p.company);

const emailKey = (e: string | null | undefined) => clean(e).toLowerCase();
const digits = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "");

/** A 4-digit ZIP is a spreadsheet's number with its leading zero gone. */
const zipText = (s: string) => (/^\d{3,4}$/.test(s) ? s.padStart(5, "0") : s);

const ADDRESS_KEYS = ["line1", "line2", "city", "state", "zip"] as const;

const addressOf = (parts: Address): Address | null => {
  const out: Address = {};
  for (const k of ADDRESS_KEYS) {
    const v = clean(parts[k]);
    if (v) out[k] = k === "zip" ? zipText(v) : v;
  }
  return Object.keys(out).length ? out : null;
};

export const addressText = (a: Address | null | undefined): string =>
  a ? ADDRESS_KEYS.map((k) => clean(a[k])).filter(Boolean).join(", ") : "";

/** The unit page's address as it is stored: trimmed, blanks left out, null for none. */
export function unitAddressInput(raw: unknown): Address | null {
  const a = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return addressOf(Object.fromEntries(ADDRESS_KEYS.map((k) => [k, clean(a[k]).slice(0, 255)])));
}

/** What writing `file` over `have` gives: a blank in the file erases nothing. Null when nothing differs. */
function mergedAddress(have: Address | null, file: Address | null): Address | null {
  if (!file) return null;
  const differs = ADDRESS_KEYS.some((k) => file[k] && clean(have?.[k]).toLowerCase() !== file[k]!.toLowerCase());
  return differs ? { ...(addressOf(have ?? {}) ?? {}), ...file } : null;
}

const money = (cents: number) => `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const balancesKey = (homes: ReadonlyArray<{ unitNumber: string; balances: BalanceLine[] }>): string =>
  homes
    .flatMap((h) => h.balances.map((b) => `${homeKey(h.unitNumber)}|${b.fundId ?? ""}|${b.cents}|${b.feesCents}`))
    .sort()
    .join(";");

interface Cells {
  line: number;
  get: (f: ImportField) => string;
  balances: Array<{ field: ImportField; header: string; value: string }>;
}

function readRows(file: ImportFile, map: ColumnMap): Cells[] {
  const columns = new Map<ImportField, number[]>();
  file.headers.forEach((h, i) => {
    const field = map[h];
    if (field) columns.set(field, [...(columns.get(field) ?? []), i]);
  });
  const headerLine = file.headerLine ?? 1;
  return file.rows.flatMap((row, n) => {
    if (!row.some((c) => clean(c))) return [];
    const get = (f: ImportField) => {
      for (const i of columns.get(f) ?? []) if (clean(row[i])) return clean(row[i]);
      return "";
    };
    const balances = [...columns.keys()]
      .filter((f) => f === "balance" || f === "fees" || f.startsWith("balance:"))
      .map((field) => ({ field, header: file.headers[columns.get(field)![0]!]!, value: get(field) }))
      .filter((b) => b.value);
    return [{ line: headerLine + 1 + n, get, balances }];
  });
}

// ── The plan ────────────────────────────────────────────────────────────────

interface FileOwner {
  slot: Slot;
  first: string;
  last: string;
  company: string;
  raw: string;
  email: string;
  phone: string;
}

interface Row {
  cells: Cells;
  home: PlannedHome;
  existing: ExistingHome | null;
  owners: FileOwner[];
  account: string;
  address: Address | null;
  mailing: Address | null;
  startDate: string | null;
  duesRate: number | null;
  percent: number | null;
}

const current = (o: ExistingOwner, today: string) => !o.endDate || o.endDate > today;

export function planHomeImport(file: ImportFile, map: ColumnMap, existing: ImportExisting, opts: ImportOptions): ImportPlan {
  const rows = readRows(file, map).map((cells) => readRow(cells, opts));

  // The same unit twice (§2.4): every row of it is refused.
  const byUnit = new Map<string, Row[]>();
  for (const r of rows) if (r.home.unitKey) byUnit.set(r.home.unitKey, [...(byUnit.get(r.home.unitKey) ?? []), r]);
  for (const same of byUnit.values()) {
    if (same.length < 2) continue;
    const lines = same.map((r) => r.home.line);
    const words = `Unit ${same[0]!.home.unitNumber} is in the file twice (rows ${lines.slice(0, -1).join(", ")} and ${lines.at(-1)}).`;
    for (const r of same) r.home.problems.push({ code: "duplicate_unit", words });
  }

  // One email, two names (§2.5).
  const byEmail = new Map<string, Array<{ row: Row; owner: FileOwner }>>();
  for (const row of rows) for (const owner of row.owners) if (owner.email) byEmail.set(owner.email, [...(byEmail.get(owner.email) ?? []), { row, owner }]);
  for (const [email, uses] of byEmail) {
    if (new Set(uses.map((u) => nameKey(u.owner))).size < 2) continue;
    const words = `${email} is on two different names in the file (rows ${[...new Set(uses.map((u) => u.row.home.line))].join(", ")}).`;
    for (const row of new Set(uses.map((u) => u.row))) row.home.problems.push({ code: "shared_email", words });
  }

  // Which home each row is.
  const homes = new Map(existing.homes.map((h) => [homeKey(h.unitNumber), h]));
  const byAccount = new Map<string, ExistingHome[]>();
  for (const h of existing.homes) {
    const a = clean(h.accountNumber).toLowerCase();
    if (a) byAccount.set(a, [...(byAccount.get(a) ?? []), h]);
  }
  for (const r of rows) {
    const accounts = byAccount.get(r.account.toLowerCase()) ?? [];
    r.existing = homes.get(r.home.unitKey) ?? (r.account && accounts.length === 1 ? accounts[0]! : null);
    r.home.unit.unitId = r.existing?.unitId ?? null;
  }

  // Two rows that match one existing home (by number and by account number).
  const taken = new Map<string, Row>();
  for (const r of rows) {
    if (!r.existing) continue;
    const other = taken.get(r.existing.unitId);
    if (other && other.home.unitKey !== r.home.unitKey) {
      r.home.problems.push({ code: "duplicate_unit", words: `Rows ${other.home.line} and ${r.home.line} are both Unit ${r.existing.unitNumber}.` });
    } else taken.set(r.existing.unitId, r);
  }

  checkAccounts(rows, existing.homes);

  const memberByEmail = new Map<string, ExistingMember[]>();
  for (const m of existing.members) {
    const e = emailKey(m.email);
    if (e) memberByEmail.set(e, [...(memberByEmail.get(e) ?? []), m]);
  }
  const ctx: Ctx = { opts, memberByEmail, planned: new Map(), seen: new Set() };
  for (const r of rows) planRow(r, ctx);

  const counts: ImportCounts = { homesNew: 0, homesSame: 0, homesChanged: 0, ownersNew: 0, ownersSame: 0, ownersChanged: 0, rowsWithProblems: 0 };
  const sameMembers = new Set<string>();
  const changedMembers = new Set<string>();
  for (const { home } of rows) {
    if (home.problems.length) {
      counts.rowsWithProblems++;
      continue;
    }
    const touched = home.unit.changes.length > 0 || home.owners.some((o) => o.action !== "same");
    if (home.unit.action === "create") counts.homesNew++;
    else if (touched) counts.homesChanged++;
    else counts.homesSame++;
    for (const o of home.owners) {
      if (o.action === "create") counts.ownersNew++;
      else if (o.memberId) (o.action === "same" ? sameMembers : changedMembers).add(o.memberId);
    }
  }
  counts.ownersChanged = changedMembers.size;
  counts.ownersSame = [...sameMembers].filter((id) => !changedMembers.has(id)).length;

  const listed = new Set(rows.map((r) => r.existing?.unitId).filter(Boolean));
  const homesNotInFile = existing.homes
    .filter((h) => !listed.has(h.unitId) && h.status !== "archived")
    .map((h) => ({
      unitId: h.unitId,
      unitNumber: h.unitNumber,
      owners: h.owners.filter((o) => o.type === "owner" && current(o, opts.today)).map(displayName),
    }));

  const good = rows.map((r) => r.home).filter((h) => !h.problems.length);
  const balances = balancesKey(good);
  return {
    homes: rows.map((r) => r.home),
    homesNotInFile,
    ignoredColumns: ignoredColumns(file, map),
    counts,
    newBalances: balances !== "" && balances !== (opts.knownBalances ?? ""),
    fingerprint: "",
  };
}

function ignoredColumns(file: ImportFile, map: ColumnMap): ImportPlan["ignoredColumns"] {
  return file.headers.flatMap((header, i) => {
    const field = map[header];
    if (!header.trim() || (field && field !== "custom") || isNoteHeader(header)) return [];
    const sample = file.rows.map((r) => clean(r[i])).filter(Boolean).slice(0, 2);
    return [{ header: header.trim(), sample }];
  });
}

/** The row's own cells, checked for what needs nothing but the row. */
function readRow(cells: Cells, opts: ImportOptions): Row {
  const problems: Problem[] = [];
  const warnings: Problem[] = [];
  const { get, line } = cells;

  // Stored as typed, without a "Unit" or "#" in front: the app writes that itself.
  const unitNumber = get("unit").replace(/^(unit|home|lot|apt\.?|apartment|#)\s*/i, "").replace(/^#/, "").trim();
  if (!unitNumber) problems.push({ code: "no_unit", words: "No unit number." });
  else if (unitNumber.length > MAX_UNIT_NUMBER_LENGTH) {
    problems.push({ code: "long_unit", words: `Unit number is longer than ${MAX_UNIT_NUMBER_LENGTH} characters.` });
  }

  const account = get("account");
  if (account.length > 60) problems.push({ code: "long_account", words: "Account number is longer than 60 characters." });

  const vacant = VACANT.test(get("owner1")) && !get("owner2") && !get("owner3");
  const owners: FileOwner[] = [];
  for (const slot of vacant ? [] : ([1, 2, 3] as const)) {
    const raw = get(`owner${slot}`);
    const email = get(`email${slot}`).toLowerCase();
    const phone = get(`phone${slot}`);
    if (!raw) {
      if (slot === 1) problems.push({ code: "no_owner", words: "No owner name. Write Vacant if nobody owns it." });
      else if (email || phone) warnings.push({ code: "no_name", words: `Owner ${slot} has an email or phone but no name: not imported.` });
      continue;
    }
    if (email && !EMAIL_RE.test(email)) problems.push({ code: "bad_email", words: `"${email}" is not an email address.` });
    if (phone && !/^1?\d{10}$/.test(digits(phone))) warnings.push({ code: "phone", words: `${phone} is not a 10-digit phone number.` });
    const name = ownerName(raw);
    if (name.company && /&/.test(raw) && !/\b(llc|inc|trust|estate|corp|company)\b/i.test(raw.replace(/\./g, ""))) {
      warnings.push({ code: "joint_name", words: "One name for two people? Put the second owner in Owner Two Name." });
    }
    owners.push({ slot, ...name, raw, email: EMAIL_RE.test(email) ? email : "", phone });
  }
  if (owners[0]?.slot === 1 && !owners[0].email) warnings.push({ code: "no_email", words: "No email: this home gets a printed letter only." });

  let startDate: string | null = null;
  const since = get("ownedSince");
  if (since) {
    startDate = parseStatementDate(since, "YYYY-MM-DD") ?? parseStatementDate(since, "M/D/YY");
    if (!startDate) problems.push({ code: "bad_date", words: `Owned since "${since}" is not a date. Write it like 2019-04-01.` });
    else if (startDate > opts.today) problems.push({ code: "future_date", words: "Owned since can't be in the future." });
    else if (opts.startDate && startDate > opts.startDate) {
      warnings.push({ code: "after_books", words: `Owned since ${startDate} is after your books' start: they owe nothing from before it.` });
    }
  } else if (opts.hasPastYears && owners.length) {
    warnings.push({ code: "no_start", words: "No owned-since date: these owners see no past year until one is set." });
  }

  let duesRate: number | null = null;
  const dues = get("duesRate");
  if (dues) {
    const cents = parseMoney(dues);
    if (cents == null || Number.isNaN(cents) || cents < 0 || cents > 9_999_999_999) {
      problems.push({ code: "bad_dues", words: `Dues "${dues}" is not an amount like 533.33.` });
    } else if (opts.duesLocked) {
      warnings.push({ code: "dues_locked", words: "Dues are not imported while QuickBooks leads your invoices." });
    } else duesRate = cents / 100;
  }

  let percent: number | null = null;
  const weight = votingWeightInput(get("percentInterest"));
  if (weight && "error" in weight) problems.push({ code: "bad_percent", words: weight.error });
  else percent = weight && "value" in weight ? weight.value : null;

  const balances = readBalances(cells, opts.funds, problems);

  return {
    cells,
    existing: null,
    owners,
    account,
    address: addressOf({ line1: get("address1"), line2: get("address2"), city: get("city"), state: get("state"), zip: get("zip") }),
    mailing: addressOf({ line1: get("contact1"), line2: get("contact2"), city: get("contactCity"), state: get("contactState"), zip: get("contactZip") }),
    startDate,
    duesRate,
    percent,
    home: {
      line,
      unitKey: homeKey(unitNumber),
      unitNumber,
      unit: { action: "create", unitId: null, changes: [], create: null },
      owners: [],
      notInFile: [],
      balances,
      problems,
      warnings,
    },
  };
}

/** The balance columns, one line per fund; fees ride on the operating line (§3.5). */
function readBalances(cells: Cells, funds: ImportOptions["funds"], problems: Problem[]): BalanceLine[] {
  const lines = new Map<string, BalanceLine>();
  const lineFor = (fundId: string | null, fundName: string) => {
    const key = fundId ?? "";
    if (!lines.has(key)) lines.set(key, { fundId, fundName, cents: 0, feesCents: 0 });
    return lines.get(key)!;
  };
  for (const { field, header, value } of cells.balances) {
    const cents = parseMoney(value);
    if (cents == null || Number.isNaN(cents)) {
      problems.push({ code: "bad_balance", words: `${header} "${value}" is not an amount.` });
      continue;
    }
    if (!cents) continue;
    if (field === "fees") {
      lineFor(null, "Operating").feesCents += cents;
      continue;
    }
    if (field === "balance") {
      lineFor(null, "Operating").cents += cents;
      continue;
    }
    const name = field.slice("balance:".length);
    const fund = funds.find((f) => f.name.trim().toLowerCase() === name.trim().toLowerCase());
    if (!fund && name.trim().toLowerCase() === "operating") lineFor(null, "Operating").cents += cents;
    else if (!fund) problems.push({ code: "no_fund", words: `${header}: no fund called ${name}.` });
    else if (fund.closed) problems.push({ code: "closed_fund", words: `${header}: the ${fund.name} fund is closed.` });
    else lineFor(fund.operating ? null : fund.id, fund.operating ? "Operating" : fund.name).cents += cents;
  }
  return [...lines.values()];
}

/** An account number belongs to one home (§9). */
function checkAccounts(rows: Row[], existing: ExistingHome[]): void {
  const inFile = new Map<string, Row>();
  for (const r of rows) {
    const key = r.account.toLowerCase();
    if (!key) continue;
    const other = inFile.get(key);
    const holder = existing.find((h) => clean(h.accountNumber).toLowerCase() === key);
    if (other) r.home.problems.push({ code: "duplicate_account", words: `Account ${r.account} is on rows ${other.home.line} and ${r.home.line}.` });
    else if (holder && holder.unitId !== r.existing?.unitId) {
      r.home.problems.push({ code: "account_taken", words: `Account ${r.account} already belongs to Unit ${holder.unitNumber}.` });
    } else inFile.set(key, r);
  }
}

interface Ctx {
  opts: ImportOptions;
  memberByEmail: Map<string, ExistingMember[]>;
  /** Members this plan makes, by email: a two-home owner is one of them. */
  planned: Map<string, PlannedOwner>;
  /** Members already met on an earlier row: a later one only fills their blanks. */
  seen: Set<string>;
}

function planRow(r: Row, ctx: Ctx): void {
  const { home, existing } = r;
  const { today } = ctx.opts;
  const id = (field: string) => `u${home.line}.${field}`;

  if (!existing) {
    home.unit = {
      action: "create",
      unitId: null,
      changes: [],
      create: {
        unit_number: home.unitNumber,
        account_number: r.account || null,
        address: r.address,
        dues_rate: r.duesRate,
        voting_weight: r.percent,
      },
    };
  } else {
    home.unitNumber = existing.unitNumber;
    const changes: FieldChange[] = [];
    const change = (field: string, label: string, from: string | null, to: string | null, apply = !from) =>
      changes.push({ id: id(field), field, label, from: from || null, to, apply });
    if (r.account && clean(existing.accountNumber).toLowerCase() !== r.account.toLowerCase()) {
      change("account_number", "Account number", existing.accountNumber, r.account);
    }
    const address = mergedAddress(existing.address, r.address);
    if (address) change("address", "Address", addressText(existing.address), addressText(address));
    if (r.duesRate != null && Math.round((existing.duesRate ?? -1) * 100) !== Math.round(r.duesRate * 100)) {
      change("dues_rate", "Monthly dues", existing.duesRate == null ? null : money(Math.round(existing.duesRate * 100)), money(Math.round(r.duesRate * 100)));
    }
    if (r.percent != null && Number(existing.votingWeight ?? -1) !== r.percent) {
      change("voting_weight", "Percentage interest", existing.votingWeight == null ? null : `${Number(existing.votingWeight)}%`, `${r.percent}%`);
    }
    if (existing.status === "archived") {
      change("status", "Status", "Archived", "Active", false);
      home.warnings.push({ code: "archived", words: `Unit ${existing.unitNumber} is archived: it is made active again only if you tick it.` });
    }
    home.unit = { action: changes.length ? "change" : "same", unitId: existing.unitId, changes, create: null };
  }

  const links = existing?.owners ?? [];
  const currentOwners = links.filter((o) => o.type === "owner" && current(o, today));
  const primary = currentOwners.find((o) => o.primary) ?? null;
  const matched = new Set<string>();

  for (const owner of r.owners) {
    const free = currentOwners.filter((o) => !matched.has(o.linkId));
    const sameEmail = owner.email ? free.filter((o) => emailKey(o.email) === owner.email) : [];
    const hit =
      sameEmail.find((o) => nameKey(o) === nameKey(owner)) ??
      (sameEmail.length === 1 ? sameEmail[0] : undefined) ??
      free.find((o) => nameKey(o) === nameKey(owner));

    const planned = plannedOwner(owner, r, ctx, hit ?? null, links);
    if (planned) {
      if (hit) matched.add(hit.linkId);
      home.owners.push(planned);
    }
  }

  // A different person as payer, where the payer now signs in (§2.5).
  const first = home.owners.find((o) => o.slot === 1);
  if (first && primary?.hasLogin && !home.owners.some((o) => o.linkId === primary.linkId)) {
    home.problems.push({
      code: "primary_login",
      words: `${displayName(primary)} signs in as this home's owner: a file does not move them. Use End Ownership on the unit first.`,
    });
  }
  // Slot 1 pays only where nobody pays yet.
  if (first && first.action !== "same" && first.action !== "change") first.primary = !primary;

  home.notInFile = currentOwners.filter((o) => !matched.has(o.linkId)).map((o) => ({ memberId: o.memberId, name: displayName(o) }));
  for (const gone of home.notInFile) {
    home.warnings.push({ code: "not_in_file", words: `Not in this file: ${gone.name}. Left as is. End their ownership on the unit if they sold.` });
  }
}

/** One owner of one row; null when a problem keeps them out. */
function plannedOwner(
  owner: FileOwner,
  r: Row,
  ctx: Ctx,
  hit: ExistingOwner | null,
  links: ExistingOwner[],
): PlannedOwner | null {
  const { home } = r;
  const { today } = ctx.opts;
  const name = displayName(owner);
  const base = { slot: owner.slot, email: owner.email || null, name, startDate: r.startDate, primary: false, create: null, key: null, linkId: null };
  const problem = (code: string, words: string) => {
    home.problems.push({ code, words });
    return null;
  };

  const shared = owner.email ? (ctx.memberByEmail.get(owner.email) ?? []) : [];

  if (hit) {
    if (owner.email && emailKey(hit.email) !== owner.email && shared.some((m) => m.memberId !== hit.memberId)) {
      return problem("email_taken", `Another person in the community already uses ${owner.email}.`);
    }
    const changes = memberChanges(owner, r, hit, ctx);
    if (r.startDate) {
      if (!hit.startDate) changes.push({ id: `o${home.line}.${owner.slot}.start_date`, field: "start_date", label: "Owned since", from: null, to: r.startDate, apply: true });
      else if (hit.startDate !== r.startDate) {
        changes.push({ id: `o${home.line}.${owner.slot}.start_date`, field: "start_date", label: "Owned since", from: hit.startDate, to: r.startDate, apply: false });
      }
    }
    return { ...base, linkId: hit.linkId, memberId: hit.memberId, action: changes.length ? "change" : "same", changes };
  }

  // A link already there that is not a current ownership is a person's call.
  const other = links.find(
    (o) => (owner.email && emailKey(o.email) === owner.email) || nameKey(o) === nameKey(owner),
  );
  if (other && other.type !== "owner" && current(other, today)) {
    return problem("not_an_owner_link", `${displayName(other)} is on this unit as a ${other.type}. Change that on the unit first.`);
  }
  if (other && !current(other, today)) {
    return problem("ended", `${displayName(other)}'s ownership of this unit ended on ${other.endDate}. Assign them on the unit if they bought it again.`);
  }

  if (shared.length > 1) {
    return problem("two_members", `Two people in the community already use ${owner.email}. Fix that on the Members page first.`);
  }
  const member = shared[0];
  if (member) {
    if (member.status === "archived" || member.status === "inactive") {
      return problem("former_member", `${displayName(member)} (${owner.email}) is ${member.status}. Restore them on the Members page first.`);
    }
    if (nameKey(member) !== nameKey(owner)) {
      home.warnings.push({ code: "other_name", words: `${owner.email} is already ${displayName(member)}: this home goes to them.` });
    }
    return { ...base, name: displayName(member), memberId: member.memberId, action: "match_other_home", changes: memberChanges(owner, r, member, ctx) };
  }

  const create: NewMember = {
    first_name: owner.first || null,
    last_name: owner.last || null,
    company: owner.company || null,
    email: owner.email || null,
    phone: owner.phone || null,
    mailing_address: r.mailing,
  };
  const earlier = owner.email ? ctx.planned.get(owner.email) : undefined;
  if (earlier) {
    // The same person's second home: one member, two links. Blanks fill from this row.
    if (!home.problems.length && earlier.create) {
      earlier.create.phone ??= create.phone;
      earlier.create.mailing_address ??= create.mailing_address;
    }
    return { ...base, memberId: null, key: earlier.key, action: "match_other_home", changes: [] };
  }

  const planned: PlannedOwner = { ...base, memberId: null, key: `${home.line}:${owner.slot}`, action: "create", changes: [], create };
  // A row with a problem makes nobody, so a later row must not lean on it.
  if (owner.email && !home.problems.length) ctx.planned.set(owner.email, planned);
  return planned;
}

/** Where the file and the member differ. A member who signs in only has blanks filled. */
function memberChanges(owner: FileOwner, r: Row, have: ExistingMember | ExistingOwner, ctx: Ctx): FieldChange[] {
  const out: FieldChange[] = [];
  const seen = ctx.seen.has(have.memberId);
  const change = (field: string, label: string, from: string | null, to: string) => {
    // A two-home owner's two rows may differ: the first one speaks for them.
    if ((seen && from) || (have.hasLogin && (from || (field !== "phone" && field !== "mailing_address")))) return;
    out.push({ id: `o${r.home.line}.${owner.slot}.${field}`, field, label, from: from || null, to, apply: !from });
  };
  if (nameKey(have) !== nameKey(owner)) change("name", "Name", displayName(have), displayName(owner));
  if (owner.email && emailKey(have.email) !== owner.email) change("email", "Email", have.email, owner.email);
  if (owner.phone && digits(have.phone).slice(-10) !== digits(owner.phone).slice(-10)) change("phone", "Phone", have.phone, owner.phone);
  const mailing = mergedAddress(have.mailing, r.mailing);
  if (mailing) change("mailing_address", "Mailing address", addressText(have.mailing), addressText(mailing));
  ctx.seen.add(have.memberId);
  return out;
}

// ── What a plan writes ──────────────────────────────────────────────────────

/** A person in a link: an existing member, or one this import makes (by key). */
export type MemberRef = { memberId: string } | { key: string };

/**
 * The plan as writes, with the person's ticks. Kept in the import record
 * before anything is written, so a retry runs exactly this again and skips
 * what is there (by unit number, import_ref, and member-and-unit).
 */
export interface ImportJob {
  units: NewUnit[];
  unitUpdates: Array<{ id: string; data: Record<string, unknown> }>;
  members: Array<{ key: string; data: NewMember }>;
  memberUpdates: Array<{ id: string; data: Record<string, unknown> }>;
  links: Array<{ unit: { unitId: string } | { unitNumber: string }; member: MemberRef; primary: boolean; startDate: string | null }>;
  startDates: Array<{ linkId: string; unitId: string; unitNumber: string; ownerName: string; previous: string | null; startDate: string }>;
  changes: Array<{ collection: string; id: string; field: string; from: string | null; to: string | null }>;
  balances: Array<BalanceLine & { line: number; unitNumber: string }>;
}

export function importJob(
  file: ImportFile,
  map: ColumnMap,
  existing: ImportExisting,
  plan: ImportPlan,
  apply: ReadonlySet<string>,
  opts: ImportOptions,
): ImportJob {
  const job: ImportJob = { units: [], unitUpdates: [], members: [], memberUpdates: [], links: [], startDates: [], changes: [], balances: [] };
  const rows = new Map(readRows(file, map).map((c) => [c.line, readRow(c, opts)]));
  const units = new Map(existing.homes.map((h) => [h.unitId, h]));
  const members = new Map(existing.members.map((m) => [m.memberId, m]));
  const memberData = new Map<string, Record<string, unknown>>();
  const creates = new Map(plan.homes.flatMap((h) => h.owners.flatMap((o) => (o.create ? [[o.key!, o.create] as const] : []))));

  for (const home of plan.homes) {
    if (home.problems.length) continue;
    const row = rows.get(home.line)!;
    if (home.unit.create) job.units.push(home.unit.create);
    const before = home.unit.unitId ? units.get(home.unit.unitId) : undefined;

    const unitData: Record<string, unknown> = {};
    for (const c of home.unit.changes) {
      if (!apply.has(c.id)) continue;
      if (c.field === "account_number") unitData.account_number = row.account;
      if (c.field === "address") unitData.address = mergedAddress(before!.address, row.address);
      if (c.field === "dues_rate") unitData.dues_rate = row.duesRate;
      if (c.field === "voting_weight") unitData.voting_weight = row.percent;
      if (c.field === "status") unitData.status = "active";
      job.changes.push({ collection: "hoa_units", id: before!.unitId, field: c.field, from: c.from, to: c.to });
    }
    if (Object.keys(unitData).length) job.unitUpdates.push({ id: before!.unitId, data: unitData });

    for (const o of home.owners) {
      if (o.action === "create" || o.action === "match_other_home") {
        job.links.push({
          unit: home.unit.unitId ? { unitId: home.unit.unitId } : { unitNumber: home.unitNumber },
          member: o.memberId ? { memberId: o.memberId } : { key: o.key! },
          primary: o.primary,
          startDate: o.startDate,
        });
      }
      const file = row.owners.find((f) => f.slot === o.slot)!;
      const member = o.memberId ? members.get(o.memberId) : undefined;
      for (const c of o.changes) {
        if (!apply.has(c.id)) continue;
        if (c.field === "start_date") {
          job.startDates.push({ linkId: o.linkId!, unitId: home.unit.unitId!, unitNumber: home.unitNumber, ownerName: o.name, previous: c.from, startDate: o.startDate! });
        } else {
          const data = memberData.get(o.memberId!) ?? {};
          if (c.field === "name") Object.assign(data, { first_name: file.first || null, last_name: file.last || null, company: file.company || null });
          if (c.field === "email") data.email = file.email;
          if (c.field === "phone") data.phone = file.phone;
          if (c.field === "mailing_address") data.mailing_address = mergedAddress(member!.mailing, row.mailing);
          memberData.set(o.memberId!, data);
        }
        job.changes.push({ collection: c.field === "start_date" ? "hoa_member_units" : "hoa_members", id: c.field === "start_date" ? o.linkId! : o.memberId!, field: c.field, from: c.from, to: c.to });
      }
    }
    job.balances.push(...home.balances.map((b) => ({ ...b, line: home.line, unitNumber: home.unitNumber })));
  }
  // Only the people a written row links to: a row with a problem makes nobody.
  const keys = new Set(job.links.flatMap((l) => ("key" in l.member ? [l.member.key] : [])));
  job.members = [...keys].map((key) => ({ key, data: creates.get(key)! }));
  job.memberUpdates = [...memberData].map(([id, data]) => ({ id, data }));
  return job;
}

/** Whether a job with these ticks would write anything worth an import. */
export function hasWork(plan: ImportPlan, apply: ReadonlySet<string>): boolean {
  if (plan.newBalances) return true;
  return plan.homes.some(
    (h) =>
      !h.problems.length &&
      (h.unit.action === "create" ||
        h.owners.some((o) => o.action === "create" || o.action === "match_other_home") ||
        h.unit.changes.some((c) => apply.has(c.id)) ||
        h.owners.some((o) => o.changes.some((c) => apply.has(c.id)))),
  );
}

/** The ticks a fresh preview starts with: every blank being filled. */
export const defaultApply = (plan: ImportPlan): string[] =>
  plan.homes.flatMap((h) => [...h.unit.changes, ...h.owners.flatMap((o) => o.changes)].filter((c) => c.apply).map((c) => c.id));

// ── Our template and the problems file ──────────────────────────────────────

export const TEMPLATE_HEADERS = [
  "Unit title/Account Number (if applicable)", "Unit Address One", "Unit Address Two", "Unit Number", "Unit City", "Unit State", "Unit Zip",
  "Owner One Name", "Owner Two Name", "Owner 1 Email", "Owner 2 Email", "Owner 1 Phone", "Owner 2 Phone",
  "Joint Ownership/Trust/Owner 3 Name", "Joint Ownership/Trust/Owner 3 Phone", "Joint Ownership/Trust/Owner 3 Email",
  "Contact Address One", "Contact Address Two", "Contact Address City", "Contact Address State", "Contact Address Zip",
  "Owned Since", "Monthly Dues", "Percentage Interest", "Balance", "Fees Owed",
];

export const TEMPLATE_EXAMPLES: ReadonlyArray<Record<string, string>> = [
  { "Unit Number": "101", "Owner One Name": "Ana Ruiz", "Owner Two Name": "Luis Ruiz", "Owner 1 Email": "ana@example.com", "Owned Since": "2019-04-01" },
  { "Unit Number": "102", "Owner One Name": "Palm Holdings LLC", "Contact Address One": "12 Bay Street", "Contact Address City": "Miami", "Contact Address State": "FL", "Contact Address Zip": "33101" },
];

/** A cell a spreadsheet would run as a formula is kept as text. */
export const inertCell = (s: string) => (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s);

/** The file's own rows with a Problem column, for the rows that have one. */
export function problemRows(file: ImportFile, plan: ImportPlan): { headers: string[]; rows: string[][] } {
  const headerLine = file.headerLine ?? 1;
  return {
    headers: [...file.headers, "Problem"].map(inertCell),
    rows: plan.homes
      .filter((h) => h.problems.length)
      .map((h) => {
        const row = file.rows[h.line - headerLine - 1] ?? [];
        return [...file.headers.map((_, i) => row[i] ?? ""), h.problems.map((p) => p.words).join(" ")].map(inertCell);
      }),
  };
}
