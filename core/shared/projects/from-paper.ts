/**
 * What a contract or proposal says, and the project it becomes
 * (docs/plan-contract-to-project.md §6.2). Pure: callers pass `today`.
 *
 * Nothing is guessed. A line the paper does not state is null, and a date that
 * depends on another one ("30 days after signing") is worked out only when that
 * one is known; otherwise its step has no date and says why. The plan is a
 * proposal for a person to check: after they change a fact, call
 * `planFromPaper` again.
 */
import { parseDate } from "@internationalized/date";
import { contractState, type Renewal } from "../vendors/contract-alerts";
import { FINISH_TITLE, START_TITLE } from "./phases";
import type { AmountPer, RecordKind, RecordOutcome } from "../vendors/history";

/** Where a fact was found. Both are null for one a person typed. */
export interface PaperSource {
  page: number | null;
  /** The words it was read from. */
  words: string | null;
}

export interface PaperValue<T> extends PaperSource {
  value: T;
}

export type PaperKind = Extract<RecordKind, "proposal" | "contract">;
export type PaperUnit = "days" | "months" | "years";
export type PaperAnchor = "signing" | "start" | "finish";

/** A day the paper names, or one it counts from another day ("2 years after completion"). */
export type PaperWhen = { on: string } | { after: { count: number; unit: PaperUnit; from: PaperAnchor } };

export interface PaperPayment extends PaperSource {
  label: string | null;
  amount: number | null;
  /** Of the price, when the paper states a share and no figure. */
  percent: number | null;
  when: PaperWhen | null;
}

export interface PaperMilestone extends PaperSource {
  label: string;
  when: PaperWhen | null;
}

export interface PaperFacts {
  vendorName: PaperValue<string> | null;
  vendorContact: PaperValue<string> | null;
  vendorEmail: PaperValue<string> | null;
  vendorPhone: PaperValue<string> | null;
  kind: PaperValue<PaperKind> | null;
  /** What it is for. */
  title: PaperValue<string> | null;
  /** In dollars. */
  price: PaperValue<number> | null;
  pricePer: PaperValue<AmountPer> | null;
  signedOn: PaperValue<string> | null;
  startsOn: PaperValue<PaperWhen> | null;
  endsOn: PaperValue<PaperWhen> | null;
  /** The contract terms of docs/spec-contract-alerts.md. */
  renewal: PaperValue<Exclude<Renewal, "unknown">> | null;
  renewsMonths: PaperValue<number> | null;
  noticeByDays: PaperValue<number> | null;
  noticeFromDays: PaperValue<number> | null;
  payments: PaperPayment[];
  milestones: PaperMilestone[];
  warrantyEndsOn: PaperValue<PaperWhen> | null;
  insuranceEndsOn: PaperValue<string> | null;
}

export const emptyPaperFacts = (): PaperFacts => ({
  vendorName: null, vendorContact: null, vendorEmail: null, vendorPhone: null,
  kind: null, title: null, price: null, pricePer: null,
  signedOn: null, startsOn: null, endsOn: null,
  renewal: null, renewsMonths: null, noticeByDays: null, noticeFromDays: null,
  payments: [], milestones: [], warrantyEndsOn: null, insuranceEndsOn: null,
});

export const paperIsEmpty = (f: PaperFacts): boolean => Object.values(f).every((v) => (Array.isArray(v) ? v.length === 0 : v === null));

export type PaperStepKind = "start" | "payment" | "milestone" | "finish" | "warranty" | "notice";

export interface PaperStep {
  /** Stable within one plan: "start", "payment-2". */
  key: string;
  kind: PaperStepKind;
  title: string;
  /** YYYY-MM-DD, or null with `why`. */
  date: string | null;
  /** Why there is no date, in plain words. */
  why: string | null;
  /** A payment's figure, in dollars. */
  amount: number | null;
  /** The "Remind us" switch: on for a date still to come. */
  remind: boolean;
  /** Where the paper says it. */
  source: PaperSource | null;
}

export interface PaperPlan {
  /** The paper on the vendor's record. */
  record: {
    kind: PaperKind;
    title: string;
    outcome: RecordOutcome;
    amount: number | null;
    amountPer: AmountPer;
    datedOn: string | null;
    startsOn: string | null;
    endsOn: string | null;
    renewal: Renewal;
    renewsMonths: number | null;
    noticeByDays: number | null;
    noticeFromDays: number | null;
  };
  project: {
    title: string;
    status: "planning" | "active";
    budget: number | null;
    memberVisible: boolean;
    startDate: string | null;
    dueDate: string | null;
  };
  /** By date; those without one last. */
  steps: PaperStep[];
}

type Known = Partial<Record<PaperAnchor, string | null>>;

const ANCHOR_WORDS: Record<PaperAnchor, { after: string; on: string; missing: string }> = {
  signing: { after: "after signing", on: "on signing", missing: "the day it was signed" },
  start: { after: "after the work starts", on: "when the work starts", missing: "the day the work starts" },
  finish: { after: "after the work ends", on: "when the work ends", missing: "the day the work ends" },
};

const NO_DATE = "The paper does not give a date.";

function resolve(when: PaperWhen | null, known: Known): { date: string | null; why: string | null } {
  if (!when) return { date: null, why: NO_DATE };
  if ("on" in when) return { date: when.on, why: null };
  const { count, unit, from } = when.after;
  const anchor = known[from];
  if (anchor) return { date: parseDate(anchor).add({ [unit]: count }).toString(), why: null };
  const words = ANCHOR_WORDS[from];
  const offset = count === 0 ? words.on : `${count} ${count === 1 ? unit.slice(0, -1) : unit} ${words.after}`;
  return { date: null, why: `It is ${offset}, and ${words.missing} is not known.` };
}

/** The project, record and steps a paper's facts propose. */
export function planFromPaper(facts: PaperFacts, today: string): PaperPlan {
  // With no kind stated it is treated as a proposal: nothing is switched on or shown to residents.
  const kind: PaperKind = facts.kind?.value ?? "proposal";
  const contract = kind === "contract";
  const title = facts.title?.value ?? "";
  const amount = facts.price?.value ?? null;
  const amountPer = facts.pricePer?.value ?? "once";
  const signed = facts.signedOn?.value ?? null;

  const start = resolve(facts.startsOn?.value ?? null, { signing: signed });
  const finish = resolve(facts.endsOn?.value ?? null, { signing: signed, start: start.date });
  const known: Known = { signing: signed, start: start.date, finish: finish.date };

  // Only a contract renews: one set on a paper since marked a proposal is not counted.
  const renewal: Renewal = (contract && facts.renewal?.value) || "unknown";
  const renewsMonths = facts.renewsMonths?.value ?? null;
  const noticeByDays = facts.noticeByDays?.value ?? null;

  const steps: PaperStep[] = [];
  const add = (step: Omit<PaperStep, "remind" | "amount" | "source">, source: PaperSource | null, figure: number | null = null) =>
    steps.push({
      ...step,
      amount: figure,
      remind: step.date !== null && step.date >= today,
      source: source && (source.page !== null || source.words !== null) ? { page: source.page, words: source.words } : null,
    });

  if (facts.startsOn) add({ key: "start", kind: "start", title: START_TITLE, ...start }, facts.startsOn);

  facts.payments.forEach((p, i) => {
    const share = p.amount === null && p.percent !== null && amount !== null && amountPer === "once" ? Math.round(amount * p.percent) / 100 : null;
    add(
      { key: `payment-${i + 1}`, kind: "payment", title: p.label ?? (facts.payments.length > 1 ? `Payment ${i + 1}` : "Payment"), ...resolve(p.when, known) },
      p,
      p.amount ?? share,
    );
  });

  facts.milestones.forEach((m, i) => add({ key: `milestone-${i + 1}`, kind: "milestone", title: m.label, ...resolve(m.when, known) }, m));

  // A contract that renews does not end on its last day: the day that matters is the notice deadline.
  if (facts.endsOn && renewal !== "renews") add({ key: "finish", kind: "finish", title: FINISH_TITLE, ...finish }, facts.endsOn);

  if (facts.warrantyEndsOn) {
    add({ key: "warranty", kind: "warranty", title: "Warranty ends", ...resolve(facts.warrantyEndsOn.value, known) }, facts.warrantyEndsOn);
  }

  // Only a signed contract can be stopped by notice.
  if (renewal === "renews") {
    let date: string | null = null;
    let why: string | null = null;
    if (noticeByDays === null) why = "The paper does not say how many days' notice it takes.";
    else if (!finish.date) why = "The day the contract ends is not known.";
    else {
      const state = contractState(
        { endsOn: finish.date, renewal, renewsMonths, noticeByDays, noticeFromDays: facts.noticeFromDays?.value ?? null, handledTerm: null, handledAs: null },
        today,
      );
      date = state?.noticeBy ?? parseDate(finish.date).subtract({ days: noticeByDays }).toString();
    }
    add({ key: "notice", kind: "notice", title: "Last day to give notice", date, why }, facts.noticeByDays ?? facts.renewal);
  }

  // A stable sort: steps without a date keep their order at the end.
  steps.sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));

  return {
    record: {
      kind,
      title,
      outcome: contract ? "accepted" : "open",
      amount,
      amountPer,
      datedOn: signed,
      startsOn: start.date,
      endsOn: finish.date,
      renewal,
      renewsMonths,
      noticeByDays,
      noticeFromDays: facts.noticeFromDays?.value ?? null,
    },
    project: {
      title,
      status: contract ? "active" : "planning",
      // A monthly or yearly price is not what the project costs.
      budget: amountPer === "once" ? amount : null,
      memberVisible: contract,
      startDate: start.date,
      dueDate: renewal === "renews" ? null : finish.date,
    },
    steps,
  };
}
