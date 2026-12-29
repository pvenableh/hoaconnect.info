/**
 * Whose home an owner's payment is for (docs/spec-bank-history-import.md F7).
 * Pure.
 *
 * The first of three sources that finds a home decides: what the sender's
 * confirmed rows were labelled; a name saved for a home; a person on a home
 * that day. One home is a suggestion, never strong; several are a question for
 * a person. A person's name matches whole, first and last: never a last name
 * alone, and never part of a word.
 */
import { payeeOf, suggestParties, type PaymentNameFacts } from "./payment-names";

export interface HomePerson {
  unitId: string;
  first: string;
  last: string;
  /** YYYY-MM-DD; null is open. */
  from: string | null;
  to: string | null;
  owner: boolean;
}

export interface HomeFacts {
  /** Payee key → the homes on its confirmed money-in rows. */
  confirmed: ReadonlyMap<string, ReadonlyArray<string>>;
  names: readonly PaymentNameFacts[];
  people: readonly HomePerson[];
  /** Each home's label ("Unit 4"); a home not in it is not offered. */
  labels: ReadonlyMap<string, string>;
}

export type HomeAnswer = { unitId: string; reason: string } | { choose: string[]; reason: string } | null;

/** Whole words, case, accents and punctuation aside. */
const wordsOf = (s: string): string[] =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ'’.]/g, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

const JOINED = /\s+(?:and|&)\s+|\s*&\s*/i;

/** "Jane & Bob Sample" → "Jane Sample", "Bob Sample": a lone first name takes the last of the next. */
function peopleIn(sender: string): string[][] {
  const parts = sender.split(JOINED).map(wordsOf).filter((p) => p.length);
  return parts.map((p, i) => {
    const after = parts.slice(i + 1).find((q) => q.length > 1);
    return p.length === 1 && after ? [...p, after.at(-1)!] : p;
  });
}

/** `a` opens the name and `b` closes it, with any middle name between. */
const framed = (name: readonly string[], a: readonly string[], b: readonly string[]): boolean =>
  name.length >= a.length + b.length && a.every((w, i) => name[i] === w) && b.every((w, i) => name[name.length - b.length + i] === w);

/** Whether the sender is this person, in either order of first and last. */
function isPerson(sender: readonly string[][], p: HomePerson): boolean {
  const last = wordsOf(p.last);
  if (!last.length) return false;
  return p.first.split(JOINED).some((f) => {
    const first = wordsOf(f);
    return first.length > 0 && sender.some((s) => framed(s, first, last) || framed(s, last, first));
  });
}

const listOf = (items: readonly string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** An archived link with an end date is a past residency and still counts; without one it was taken back. */
export const isPastLink = (link: { status?: string | null; end_date?: string | null }): boolean => link.status !== "archived" || !!link.end_date;

export function homeOfSender(row: { name: string; date: string; payeeKey: string }, facts: HomeFacts): HomeAnswer {
  if (!row.payeeKey) return null;
  const sender = payeeOf(row.name) ?? row.name;
  const known = (ids: Iterable<string>) => [...new Set(ids)].filter((id) => facts.labels.has(id));
  const label = (id: string) => facts.labels.get(id)!;
  const several = (ids: string[], who: string): HomeAnswer => {
    const sorted = [...ids].sort((a, b) => label(a).localeCompare(label(b), "en", { numeric: true }));
    return { choose: sorted, reason: `${who} is on ${listOf(sorted.map(label))}. Choose the home.` };
  };
  const answer = (ids: string[], reason: (unit: string) => string, who = sender): HomeAnswer =>
    ids.length === 1 ? { unitId: ids[0]!, reason: reason(label(ids[0]!)) } : several(ids, who);

  const before = known(facts.confirmed.get(row.payeeKey) ?? []);
  if (before.length) return answer(before, (u) => `Labelled ${u} before`);

  const saved = known(suggestParties({ name: row.name, date: row.date }, facts.names).flatMap((s) => (s.kind === "unit" ? [s.id] : [])));
  if (saved.length) return answer(saved, (u) => `A name saved for ${u}`);

  const day = row.date.slice(0, 10);
  const words = peopleIn(sender);
  const here = facts.people.filter(
    (p) => facts.labels.has(p.unitId) && (!p.from || p.from.slice(0, 10) <= day) && (!p.to || day <= p.to.slice(0, 10)) && isPerson(words, p),
  );
  if (!here.length) return null;
  const units = known(here.map((p) => p.unitId));
  const name = `${here[0]!.first} ${here[0]!.last}`.trim();
  const owns = here.some((p) => p.owner);
  return answer(units, (u) => `${name} ${owns ? "owned" : "lived in"} ${u} then`, name);
}
