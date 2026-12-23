/**
 * The one line on Finances (docs/spec-month-close.md §4; package C.4). Pure.
 *
 * For the latest month not yet signed off whose last day has passed. Plain words: no "debit", "credit",
 * "reconcile" or "journal". Owners never see it (the route only answers people who may read the money).
 */
import { lastDayOf, monthName, prevPeriod } from "./months";

export interface MonthLineMonth {
  period: string;
  state: "open" | "checked" | "signed_off";
  /** Things to look at over every account (a missing bank balance counts as one). */
  toLookAt: number;
}

export interface MonthLine {
  /** What the line says. */
  text: string;
  /** The month the sheet opens on. */
  period: string;
  /** agree | look | checked | signed | behind: for the icon and tone. */
  tone: "agree" | "look" | "checked" | "signed" | "behind";
  /** The checker may mark the month checked from the line. */
  canMarkChecked: boolean;
}

const list = (names: string[]) => (names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * `months` are the months with a ledger state, oldest first (a month with no row is open). `today` is the
 * community's local day. The books start month is the first month there is.
 */
export function monthLine(input: { today: string; months: readonly MonthLineMonth[]; viewerCanCheck: boolean; viewerCanSignOff?: boolean; booksStartPeriod: string }): MonthLine | null {
  const ended = (p: string) => lastDayOf(p) < input.today;
  const byPeriod = new Map(input.months.map((m) => [m.period, m]));
  // Walk back from the last ended month to the first one signed off (or the start).
  const lastEnded = ended(prevPeriod(input.today.slice(0, 7))) ? prevPeriod(input.today.slice(0, 7)) : null;
  if (!lastEnded || lastEnded < input.booksStartPeriod) return null;
  const unsigned: MonthLineMonth[] = [];
  for (let p = lastEnded; p >= input.booksStartPeriod; p = prevPeriod(p)) {
    const m = byPeriod.get(p) ?? { period: p, state: "open" as const, toLookAt: 0 };
    if (m.state === "signed_off") break;
    unsigned.unshift(m);
    if (unsigned.length > 24) break;
  }
  if (!unsigned.length) return { text: `${monthName(lastEnded)} is signed off.`, period: lastEnded, tone: "signed", canMarkChecked: false };
  const latest = unsigned.at(-1)!;
  const span = (ms: MonthLineMonth[]) => list(ms.length > 3 ? [`${monthName(ms[0]!.period)} to ${monthName(ms.at(-1)!.period)}`] : ms.map((m) => monthName(m.period)));
  const youMay = input.viewerCanSignOff ? " You can sign it off if you did not check it." : "";
  if (unsigned.length > 1) {
    // Say which are not checked and which wait for a second person (walk #13, #14).
    const open = unsigned.filter((m) => m.state !== "checked");
    const waiting = unsigned.filter((m) => m.state === "checked");
    const parts: string[] = [];
    if (open.length) parts.push(`${span(open)} ${open.length > 1 ? "are" : "is"} not checked yet.`);
    if (waiting.length) parts.push(`${span(waiting)} ${waiting.length > 1 ? "are" : "is"} checked and waiting for a second person to sign off.${waiting.length === 1 ? youMay : ""}`);
    return { text: parts.join(" "), period: unsigned[0]!.period, tone: "behind", canMarkChecked: false };
  }
  const name = monthName(latest.period);
  if (latest.state === "checked") return { text: `${name} is checked. Waiting for a second person to sign it off.${youMay}`, period: latest.period, tone: "checked", canMarkChecked: false };
  if (latest.toLookAt > 0) return { text: `${name}: ${latest.toLookAt} ${latest.toLookAt === 1 ? "thing" : "things"} to look at`, period: latest.period, tone: "look", canMarkChecked: false };
  return { text: input.viewerCanCheck ? `${name} agrees with the bank. Mark it checked.` : `${name} agrees with the bank.`, period: latest.period, tone: "agree", canMarkChecked: input.viewerCanCheck };
}
