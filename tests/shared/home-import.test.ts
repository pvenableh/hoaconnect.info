/**
 * Import homes and owners: the reader and the plan
 * (docs/spec-payments-onboarding.md §2, package 5.1).
 */
import { describe, expect, it } from "vitest";
import {
  defaultApply, guessMap, hasWork, importJob, inertCell, ownerName, planHomeImport, problemRows,
  type ExistingHome, type ExistingMember, type ImportExisting, type ImportFile, type ImportOptions,
} from "../../core/shared/units/home-import";
import { readXlsx, serialDay, XlsxError } from "../../core/server/utils/xlsx-read";
import { readImportFile } from "../../core/server/utils/home-import";
import { day, PAYHOA_HEADERS, payhoaFiveHomes, xlsx } from "../fixtures/home-import/xlsx";

const opts: ImportOptions = { today: "2026-12-13", startDate: "2027-01-01", funds: [{ id: "op", name: "Operating", operating: true }, { id: "res", name: "Reserve savings" }, { id: "old", name: "Paving", closed: true }] };
const empty: ImportExisting = { homes: [], members: [] };

const HEADERS = ["Unit Number", "Owner One Name", "Owner Two Name", "Owner 1 Email", "Owner 2 Email", "Owner 1 Phone", "Owned Since", "Monthly Dues", "Percentage Interest", "Account Number", "Balance", "Fees Owed"];
const fileOf = (rows: Array<Record<string, string>>, headers = HEADERS): ImportFile => ({ headers, rows: rows.map((r) => headers.map((h) => r[h] ?? "")) });
const plan = (file: ImportFile, existing = empty, o = opts) => planHomeImport(file, guessMap(file.headers).map, existing, o);
const codes = (p: ReturnType<typeof plan>, i: number) => p.homes[i]!.problems.map((x) => x.code);
const warns = (p: ReturnType<typeof plan>, i: number) => p.homes[i]!.warnings.map((x) => x.code);

/** The community after a plan was imported (what a second run reads). */
function after(file: ImportFile, existing: ImportExisting = empty): ImportExisting {
  const p = plan(file, existing);
  const job = importJob(file, guessMap(file.headers).map, existing, p, new Set(defaultApply(p)), opts);
  const homes: ExistingHome[] = structuredClone(existing.homes);
  const members: ExistingMember[] = structuredClone(existing.members);
  const byKey = new Map<string, ExistingMember>();
  job.units.forEach((u, i) => homes.push({ unitId: `u${homes.length + i}`, unitNumber: u.unit_number, accountNumber: u.account_number, address: u.address, duesRate: u.dues_rate, votingWeight: u.voting_weight, status: "active", owners: [] }));
  for (const m of job.members) {
    const member = { memberId: `m${members.length}`, first: m.data.first_name ?? "", last: m.data.last_name ?? "", company: m.data.company ?? "", email: m.data.email, phone: m.data.phone, mailing: m.data.mailing_address, status: "active", hasLogin: false };
    members.push(member);
    byKey.set(m.key, member);
  }
  job.links.forEach((l, i) => {
    const home = homes.find((h) => ("unitId" in l.unit ? h.unitId === l.unit.unitId : h.unitNumber === l.unit.unitNumber))!;
    const m = "key" in l.member ? byKey.get(l.member.key)! : members.find((x) => x.memberId === (l.member as { memberId: string }).memberId)!;
    home.owners.push({ ...m, linkId: `l${home.unitId}-${i}`, startDate: l.startDate, endDate: null, primary: l.primary, type: "owner" });
  });
  return { homes, members };
}

const BASE = [
  { "Unit Number": "101", "Owner One Name": "Ana Ruiz", "Owner Two Name": "Luis Ruiz", "Owner 1 Email": "ana@example.com", "Owner 1 Phone": "305-555-0101", "Owned Since": "2019-04-01", "Monthly Dues": "$533.33", "Percentage Interest": "3.5714", "Account Number": "A-1" },
  { "Unit Number": "102", "Owner One Name": "Sam Ortiz", "Owner 1 Email": "sam@example.com" },
  { "Unit Number": "103", "Owner One Name": "Ana Ruiz", "Owner 1 Email": "ANA@example.com" },
];

describe("reading the file", () => {
  it("PayHOA's template with five sample rows", () => {
    const file = readImportFile(payhoaFiveHomes(), "payhoa-units.xlsx");
    expect(file.format).toBe("xlsx");
    expect(file.headers).toEqual(PAYHOA_HEADERS.map((h) => h.trim()));
    expect(file.rows).toHaveLength(5);
    expect(file.rows[0]![3]).toBe("101");
    expect(file.rows[3]![20]).toBe("2134");
    const { map, missing } = guessMap(file.headers);
    expect(missing).toEqual([]);
    expect(map["Contract Address State"]).toBe("contactState");
    expect(map["Custom Field"]).toBe("custom");
    expect(map["Unit title/Account Number (if applicable)"]).toBe("account");

    const p = planHomeImport(file, map, empty, opts);
    expect(p.counts).toEqual({ homesNew: 5, homesSame: 0, homesChanged: 0, ownersNew: 6, ownersSame: 0, ownersChanged: 0, rowsWithProblems: 0 });
    // The note in column Y is not listed; the custom columns are, with their values.
    expect(p.ignoredColumns.map((c) => c.header)).toEqual(["Custom Field", "Custom field", "Custom field"]);
    expect(p.ignoredColumns[0]!.sample).toEqual(["PLT-9"]);
    // The two-home owner is one person, matched by email whatever its case.
    expect(p.homes[2]!.owners[0]).toMatchObject({ action: "match_other_home", key: "2:1" });
    expect(p.homes[3]!.owners[0]!.create).toMatchObject({ company: "Palm Holdings, LLC", first_name: null, mailing_address: { line1: "12 Bay Street", city: "Miami", state: "FL", zip: "02134" } });
    expect(p.homes[1]!.owners[0]!.create).toMatchObject({ first_name: "Sam", last_name: "Ortiz" });
    expect(p.homes[4]!.owners.map((o) => [o.slot, o.name, o.primary])).toEqual([[1, "Mary Ann Smith", true], [3, "Kim Lee", false]]);
  });

  it("a CSV with a BOM, CRLF and quoted commas", () => {
    const csv = '﻿\r\nUnit,Owner,Mailing Address\r\n"4B","Smith, Mary","1 Main St, Suite 2"\r\n';
    const file = readImportFile(Buffer.from(csv), "homes.csv");
    expect(file).toMatchObject({ format: "csv", headers: ["Unit", "Owner", "Mailing Address"], headerLine: 2 });
    const p = plan(file);
    expect(p.homes[0]).toMatchObject({ line: 3, unitNumber: "4B" });
    expect(p.homes[0]!.owners[0]!.create).toMatchObject({ first_name: "Mary", last_name: "Smith", mailing_address: { line1: "1 Main St, Suite 2" } });
  });

  it("date cells become days; .xls, Numbers and broken files are refused", () => {
    expect(readXlsx(xlsx([["Unit", "Owned Since"], [7, day("2019-04-30")]]))[1]).toEqual(["7", "2019-04-30"]);
    expect(serialDay(1)).toBe("1900-01-01");
    expect(() => readXlsx(Buffer.from("PK not a zip"))).toThrow(XlsxError);
    for (const [bytes, name] of [[Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]), "old.csv"], [Buffer.from("x"), "a.xls"], [Buffer.from("x"), "a.numbers"], [Buffer.from("PK junk"), "a.xlsx"]] as const) {
      expect(() => readImportFile(bytes, name)).toThrow("Save it as .xlsx or .csv and try again.");
    }
    expect(() => readImportFile(Buffer.from("Unit,Owner\n"), "a.csv")).toThrow("no homes");
  });

  it("asks for the columns it cannot find, and offers the remembered choice first", () => {
    expect(guessMap(["Apartment no", "Who"]).missing).toEqual(["unit", "owner1"]);
    expect(guessMap(["Apartment no", "Who"], { "Apartment no": "unit", Who: "owner1" }).missing).toEqual([]);
    expect(guessMap(["Balance Reserve savings", "Balance", "Fees Owed"]).map).toEqual({ "Balance Reserve savings": "balance:Reserve savings", Balance: "balance", "Fees Owed": "fees" });
  });
});

describe("names", () => {
  it("splits at the last space, turns 'Last, First' round and keeps companies whole", () => {
    expect(ownerName("Mary Ann Smith")).toEqual({ first: "Mary Ann", last: "Smith", company: "" });
    expect(ownerName("Smith, Mary")).toEqual({ first: "Mary", last: "Smith", company: "" });
    expect(ownerName("Ruiz Family Trust").company).toBe("Ruiz Family Trust");
    expect(ownerName("John & Jane Doe").company).toBe("John & Jane Doe");
    expect(ownerName("Price").first).toBe("Price");
  });
});

describe("problems block a row; warnings do not", () => {
  it("each problem in §2.5", () => {
    const long = "x".repeat(41);
    const p = plan(
      fileOf([
        { "Owner One Name": "No Unit" },
        { "Unit Number": long, "Owner One Name": "A B" },
        { "Unit Number": "4B", "Owner One Name": "A B" },
        { "Unit Number": "Unit 4b", "Owner One Name": "C D" },
        { "Unit Number": "5", "Owner One Name": "E F", "Owner 1 Email": "nope" },
        { "Unit Number": "6", "Owner One Name": "G H", "Owner 1 Email": "one@x.co" },
        { "Unit Number": "7", "Owner One Name": "I J", "Owner 1 Email": "one@x.co" },
        { "Unit Number": "8", "Owner One Name": "K L", "Owned Since": "next week" },
        { "Unit Number": "9", "Owner One Name": "M N", "Owned Since": "2027-03-01" },
        { "Unit Number": "10", "Owner One Name": "O P", "Monthly Dues": "lots" },
        { "Unit Number": "11", "Owner One Name": "Q R", "Percentage Interest": "200" },
        { "Unit Number": "12", "Owner One Name": "S T", Balance: "a lot" },
        { "Unit Number": "13" },
      ]),
    );
    expect(p.homes.map((h) => h.problems.map((x) => x.code))).toEqual([
      ["no_unit"], ["long_unit"], ["duplicate_unit"], ["duplicate_unit"], ["bad_email"], ["shared_email"], ["shared_email"],
      ["bad_date"], ["future_date"], ["bad_dues"], ["bad_percent"], ["bad_balance"], ["no_owner"],
    ]);
    expect(p.homes[2]!.problems[0]!.words).toBe("Unit 4B is in the file twice (rows 4 and 5).");
    expect(p.counts).toMatchObject({ rowsWithProblems: 13, homesNew: 0, ownersNew: 0 });
    expect(hasWork(p, new Set())).toBe(false);
  });

  it("balance columns name funds: unknown and closed are refused, fees ride on Operating", () => {
    const headers = ["Unit", "Owner", "Balance", "Balance Reserve savings", "Balance Roof", "Balance Paving", "Fees Owed"];
    const p = plan(fileOf([{ Unit: "1", Owner: "A B", Balance: "$1,066.66", "Balance Reserve savings": "(40.00)", "Fees Owed": "25" }], headers));
    expect(p.homes[0]!.balances).toEqual([
      { fundId: null, fundName: "Operating", cents: 106666, feesCents: 2500 },
      { fundId: "res", fundName: "Reserve savings", cents: -4000, feesCents: 0 },
    ]);
    const bad = plan(fileOf([{ Unit: "1", Owner: "A B", "Balance Roof": "10", "Balance Paving": "10" }], headers));
    expect(bad.homes[0]!.problems.map((x) => x.words)).toEqual(["Balance Roof: no fund called Roof.", "Balance Paving: the Paving fund is closed."]);
  });

  it("vacant homes have no owner; the rest are warnings", () => {
    const p = plan(
      fileOf([
        { "Unit Number": "1", "Owner One Name": "Vacant" },
        { "Unit Number": "2", "Owner One Name": "John & Jane Doe", "Owner 1 Phone": "555" },
        { "Unit Number": "3", "Owner One Name": "A B", "Owned Since": "2027-03-01" },
      ]),
      empty,
      { ...opts, today: "2028-01-01", hasPastYears: true },
    );
    expect(p.homes[0]).toMatchObject({ problems: [], owners: [], unit: { action: "create" } });
    expect(warns(p, 1)).toEqual(expect.arrayContaining(["joint_name", "phone", "no_email", "no_start"]));
    expect(warns(p, 2)).toContain("after_books");
    expect(p.counts.rowsWithProblems).toBe(0);
  });
});

describe("matching what is already there", () => {
  it("the same file again plans nothing", () => {
    const file = fileOf(BASE);
    const p = plan(file, after(file));
    expect(p.counts).toEqual({ homesNew: 0, homesSame: 3, homesChanged: 0, ownersNew: 0, ownersSame: 3, ownersChanged: 0, rowsWithProblems: 0 });
    expect(p.homes.flatMap((h) => h.owners.map((o) => o.action))).toEqual(["same", "same", "same", "same"]);
    expect(p.homes.flatMap((h) => [...h.unit.changes, ...h.owners.flatMap((o) => o.changes)])).toEqual([]);
    expect(hasWork(p, new Set(defaultApply(p)))).toBe(false);
  });

  it("an edited file plans only the difference, filled blanks ticked and replacements not", () => {
    const existing = after(fileOf(BASE));
    const edited = fileOf([
      { ...BASE[0]!, "Monthly Dues": "600" },
      { ...BASE[1]!, "Owner 1 Phone": "305-555-0199" },
      { "Unit Number": "104", "Owner One Name": "New Person", "Owner 1 Email": "new@example.com" },
    ]);
    const p = plan(edited, existing);
    expect(p.counts).toMatchObject({ homesNew: 1, homesChanged: 2, homesSame: 0, ownersNew: 1, ownersChanged: 1 });
    expect(p.homes[0]!.unit.changes).toEqual([expect.objectContaining({ field: "dues_rate", from: "$533.33", to: "$600.00", apply: false })]);
    expect(p.homes[1]!.owners[0]!.changes).toEqual([expect.objectContaining({ field: "phone", from: null, to: "305-555-0199", apply: true })]);
    expect(p.homesNotInFile.map((h) => h.unitNumber)).toEqual(["103"]);

    const job = importJob(edited, guessMap(edited.headers).map, existing, p, new Set(defaultApply(p)), opts);
    expect(job.units.map((u) => u.unit_number)).toEqual(["104"]);
    expect(job.unitUpdates).toEqual([]);
    expect(job.members.map((m) => m.data.email)).toEqual(["new@example.com"]);
    expect(job.memberUpdates).toEqual([{ id: "m2", data: { phone: "305-555-0199" } }]);
    expect(job.links).toHaveLength(1);
  });

  it("a home by its account number; an account on another home is refused", () => {
    const existing = after(fileOf(BASE));
    const renamed = plan(fileOf([{ "Unit Number": "101A", "Account Number": "a-1", "Owner One Name": "Ana Ruiz", "Owner 1 Email": "ana@example.com" }]), existing);
    expect(renamed.homes[0]).toMatchObject({ unitNumber: "101", problems: [] });
    const taken = plan(fileOf([{ "Unit Number": "102", "Account Number": "A-1", "Owner One Name": "Sam Ortiz" }]), existing);
    expect(codes(taken, 0)).toEqual(["account_taken"]);
  });

  it("an owner not on the row is left and listed; a new person does not take over as payer", () => {
    const existing = after(fileOf(BASE));
    const p = plan(fileOf([{ "Unit Number": "102", "Owner One Name": "Nia New" }]), existing);
    expect(p.homes[0]!.notInFile.map((o) => o.name)).toEqual(["Sam Ortiz"]);
    expect(p.homes[0]!.owners[0]).toMatchObject({ action: "create", primary: false });
    existing.homes[1]!.owners[0]!.hasLogin = true;
    expect(codes(plan(fileOf([{ "Unit Number": "102", "Owner One Name": "Nia New" }]), existing), 0)).toEqual(["primary_login"]);
  });

  it("a member who signs in only has blanks filled", () => {
    const existing = after(fileOf(BASE));
    existing.homes[1]!.owners[0]!.hasLogin = true;
    const p = plan(fileOf([{ "Unit Number": "102", "Owner One Name": "Samuel Ortiz", "Owner 1 Email": "sam@example.com", "Owner 1 Phone": "3055550100" }]), existing);
    expect(p.homes[0]!.owners[0]!.changes.map((c) => c.field)).toEqual(["phone"]);
  });

  it("two people with one email, a former member, a tenant and an ended owner are refused", () => {
    const existing = after(fileOf(BASE));
    const sam = existing.members.find((m) => m.email === "sam@example.com")!;
    const ask = () => plan(fileOf([{ "Unit Number": "200", "Owner One Name": "Sam Ortiz", "Owner 1 Email": "sam@example.com" }]), existing);
    expect(ask().homes[0]!.owners[0]).toMatchObject({ action: "match_other_home", memberId: sam.memberId });
    existing.members.push({ ...sam, memberId: "twin" });
    expect(codes(ask(), 0)).toEqual(["two_members"]);
    existing.members.pop();
    sam.status = "archived";
    expect(codes(ask(), 0)).toEqual(["former_member"]);

    const row = fileOf([{ "Unit Number": "102", "Owner One Name": "Sam Ortiz", "Owner 1 Email": "sam@example.com" }]);
    existing.homes[1]!.owners[0]!.type = "tenant";
    expect(codes(plan(row, existing), 0)).toEqual(["not_an_owner_link"]);
    Object.assign(existing.homes[1]!.owners[0]!, { type: "owner", endDate: "2026-01-01" });
    expect(codes(plan(row, existing), 0)).toEqual(["ended"]);
  });

  it("a start date fills a blank; an archived unit comes back only when ticked", () => {
    const existing = after(fileOf(BASE));
    existing.homes[1]!.status = "archived";
    const p = plan(fileOf([{ "Unit Number": "102", "Owner One Name": "Sam Ortiz", "Owner 1 Email": "sam@example.com", "Owned Since": "4/1/2019" }]), existing);
    expect(p.homes[0]!.owners[0]!.changes).toEqual([expect.objectContaining({ field: "start_date", to: "2019-04-01", apply: true })]);
    expect(p.homes[0]!.unit.changes).toEqual([expect.objectContaining({ field: "status", apply: false })]);
  });
});

describe("the problems file and the template", () => {
  it("gives the file's own rows with a Problem column, formulas made inert", () => {
    const file = fileOf([{ "Unit Number": "=1+1", "Owner One Name": "A B", "Owner 1 Email": "bad" }, BASE[1]!]);
    const out = problemRows(file, plan(file));
    expect(out.headers.at(-1)).toBe("Problem");
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]![0]).toBe("'=1+1");
    expect(inertCell("-400")).toBe("-400");
  });
});
