/**
 * Whose home a sender is (docs/spec-bank-history-import.md F7): the made-up
 * Chase file's six Zelle senders against made-up homes and people.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { layoutFor } from "#core/shared/bank/bank-layouts";
import { homeOfSender, isPastLink, type HomeFacts, type HomePerson } from "#core/shared/bank/past-homes";
import { payeeKey } from "#core/shared/bank/payee-key";
import { nameKey } from "#core/shared/bank/payment-names";
import { suggestLines } from "#core/shared/bank/row-lines";
import { csvHeaders, readCsvStatement } from "#core/shared/bank/statement-import";

const person = (unitId: string, first: string, last: string, extra: Partial<HomePerson> = {}): HomePerson => ({ unitId, first, last, from: null, to: null, owner: true, ...extra });
const labels = new Map(["1", "2", "3", "4", "5", "6"].map((n) => [`u${n}`, `Unit ${n}`]));
const facts = (patch: Partial<HomeFacts> = {}): HomeFacts => ({ confirmed: new Map(), names: [], people: [], labels, ...patch });
const ask = (name: string, date = "2025-06-01", f: HomeFacts = facts()) => homeOfSender({ name, date, payeeKey: payeeKey({ name }) }, f);
const zelle = (who: string) => `Zelle payment from ${who} BAC0000abc12`;

const text = readFileSync(resolve(process.cwd(), "tests/fixtures/statements/Chase1111_Activity.csv"), "utf8");
const senders = readCsvStatement(text, layoutFor(csvHeaders(text))!.map).rows.filter((r) => r.date >= "2025-01-01" && /zelle payment from/i.test(r.name));

/** Bram is on no home; Hollis sold unit 3 to Tessa's neighbour and moved to 4 on 1 July. */
const people = [
  person("u1", "Tessa", "Moorhen"),
  person("u2", "Otto", "Vancleave"),
  person("u5", "Pilar", "Quenby", { owner: false }),
  person("u3", "Hollis", "Abernay", { to: "2025-06-30" }),
  person("u4", "Hollis", "Abernay", { from: "2025-07-01" }),
  person("u6", "Noor", "Fairbank"),
];

describe("the fixture's senders", () => {
  it("five are suggested on the right homes, by date, and the sixth is not known", () => {
    const got = new Map<string, Set<string>>();
    for (const r of senders) {
      const a = ask(r.name, r.date, facts({ people }));
      const who = /from (\w+ \w+)/i.exec(r.name)![1]!.toUpperCase();
      const home = a && "unitId" in a ? a.unitId : "none";
      got.set(who, (got.get(who) ?? new Set()).add(home === "none" ? home : `${home}${who === "HOLLIS ABERNAY" ? (r.date < "2025-07-01" ? " before" : " after") : ""}`));
    }
    expect(Object.fromEntries([...got].map(([k, v]) => [k, [...v].sort()]))).toEqual({
      "TESSA MOORHEN": ["u1"],
      "OTTO VANCLEAVE": ["u2"],
      "PILAR QUENBY": ["u5"],
      "HOLLIS ABERNAY": ["u3 before", "u4 after"],
      "NOOR FAIRBANK": ["u6"],
      "BRAM KESSELRING": ["none"],
    });
  });

  it("the sixth, once labelled, is suggested", () => {
    const name = senders.find((r) => /KESSELRING/.test(r.name))!.name;
    expect(ask(name, "2025-06-01", facts({ confirmed: new Map([[payeeKey({ name }), ["u2"]]]) }))).toEqual({ unitId: "u2", reason: "Labelled Unit 2 before" });
  });
});

describe("matching a name", () => {
  const f = facts({ people: [person("u1", "Jane", "Sample"), person("u2", "Robert", "Van Dyke", { owner: false })] });

  it("takes either order, a middle name, accents and two people joined", () => {
    for (const who of ["JANE SAMPLE", "SAMPLE JANE", "Jane Q. Sample", "JANÉ SAMPLE", "JANE AND BOB SAMPLE", "BOB SAMPLE & JANE SAMPLE"]) {
      expect(ask(zelle(who), "2025-06-01", f), who).toEqual({ unitId: "u1", reason: "Jane Sample owned Unit 1 then" });
    }
    expect(ask(zelle("ROBERT VAN DYKE"), "2025-06-01", f)).toEqual({ unitId: "u2", reason: "Robert Van Dyke lived in Unit 2 then" });
  });

  it("never matches a last name alone or part of a word", () => {
    for (const who of ["SAMPLE", "J SAMPLE", "JANE SAMPLES", "JANET SAMPLE", "DYKE ROBERT"]) expect(ask(zelle(who), "2025-06-01", f), who).toBeNull();
  });

  it("asks a person when the name is on several homes", () => {
    const two = facts({ people: [person("u4", "Jane", "Sample"), person("u1", "Jane", "Sample")] });
    expect(ask(zelle("JANE SAMPLE"), "2025-06-01", two)).toEqual({ choose: ["u1", "u4"], reason: "Jane Sample is on Unit 1 and Unit 4. Choose the home." });
  });
});

describe("which source wins", () => {
  const name = zelle("JANE SAMPLE");
  const saved = { id: "n1", unit: "u3", vendor: null, name: "Jane Sample", key: nameKey("Jane Sample"), start_date: null, end_date: null };
  const all = facts({ confirmed: new Map([[payeeKey({ name }), ["u2"]]]), names: [saved], people: [person("u1", "Jane", "Sample")] });

  it("earlier labels, then a saved name, then a person", () => {
    expect(ask(name, "2025-06-01", all)).toEqual({ unitId: "u2", reason: "Labelled Unit 2 before" });
    expect(ask(name, "2025-06-01", { ...all, confirmed: new Map() })).toEqual({ unitId: "u3", reason: "A name saved for Unit 3" });
    expect(ask(name, "2025-06-01", { ...all, confirmed: new Map(), names: [] })).toEqual({ unitId: "u1", reason: "Jane Sample owned Unit 1 then" });
  });

  it("is suggested before the dues rule, never strongly; among several homes the dues rule picks", () => {
    const dues = [{ unitId: "u1", cents: 100 }, { unitId: "u5", cents: 100 }];
    expect(suggestLines({ amountCents: 100 }, { home: { unitId: "u2", reason: "r" }, dues })[0]).toMatchObject({ unitId: "u2", strength: "suggest", suggestedFrom: "same_payee" });
    expect(suggestLines({ amountCents: 100 }, { home: { choose: ["u1", "u2"], reason: "r" }, dues })[0]).toMatchObject({ unitId: "u1", suggestedFrom: "dues_amount" });
    expect(suggestLines({ amountCents: 100 }, { home: { choose: ["u2", "u3"], reason: "r" }, dues })).toEqual([]);
    expect(suggestLines({ amountCents: -100 }, { home: { unitId: "u2", reason: "r" } })).toEqual([]);
  });
});

describe("which home links count (F22)", () => {
  it("counts a current one and an ended one that was archived, not one taken back", () => {
    expect(isPastLink({ status: "published", end_date: null })).toBe(true);
    expect(isPastLink({ status: "archived", end_date: "2025-08-31" })).toBe(true);
    expect(isPastLink({ status: "archived", end_date: null })).toBe(false);
  });
});
