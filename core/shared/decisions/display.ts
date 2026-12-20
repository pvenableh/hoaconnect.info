/**
 * The words the Decisions pages say (docs/spec-decisions.md, "Pages"): the
 * caller's state on a list card ("Your unit voted for Option 2", "Vote by Thu,
 * Aug 7"), the vote confirm that names the choice, the unit and what it is
 * changing from, a cost with its note, and the editor's deadline field.
 *
 * Everything here reads a `DecisionItem` as the routes built it for this
 * caller, so it never sees more than the caller may: a unit's vote and who set
 * it reach only that unit's owners, and only they get a sentence about it.
 *
 * Pure: no Directus, no H3, no clock (the caller passes a date formatter).
 */
import type { DecisionItem, DecisionOptionOut, UnitVoteOut } from "./view";

export type DateWords = (iso: string) => string;

const quote = (s: string) => `“${s}”`;

/** "Option A", "Option A and Option B", "A, B and C". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** An option's label by key; the key itself when the option is gone. */
export function optionLabel(decision: Pick<DecisionItem, "options">, key: string): string {
  return decision.options.find((o) => o.key === key)?.label ?? key;
}

/** "Unit 1A", or "your unit" when it has no number. */
export const unitWords = (u: Pick<UnitVoteOut, "unitNumber">) => (u.unitNumber ? `Unit ${u.unitNumber}` : "your unit");

/** "$12,500" (no cents when whole), and the note after it: "$12,500 per unit, one-time". */
export function costWords(option: Pick<DecisionOptionOut, "cost" | "cost_note">): string | null {
  if (option.cost == null) return option.cost_note || null;
  const whole = Number.isInteger(option.cost);
  const amount = option.cost.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return option.cost_note ? `${amount} ${option.cost_note}` : amount;
}

/**
 * The caller's state on a list card, or null when there is nothing about them
 * to say (they run it and do not vote, or it is not put to them).
 */
export function callerStateSentence(d: DecisionItem, when: DateWords): string | null {
  if (d.status === "draft") return d.shared_at ? "Questions are open. Voting has not started." : "Draft: members do not see it until it opens";
  const closed = d.status === "closed";
  if (d.kind === "ballot") {
    const units = d.you.units;
    if (!units.length) return null;
    const one = (u: UnitVoteOut, solo: boolean) => {
      const who = solo ? "Your unit" : unitWords(u);
      if (u.vote) return `${who} voted for ${optionLabel(d, u.vote.optionId)}`;
      return closed ? `${who} did not vote` : `${who} has not voted`;
    };
    const parts = units.map((u) => one(u, units.length === 1));
    const anyMissing = units.some((u) => !u.vote);
    const sentence = parts.join(" · ");
    if (!closed && anyMissing && d.you.canVote && d.closes_at) return `${sentence}. Vote by ${when(d.closes_at)}`;
    return sentence;
  }
  const mine = d.you.mine;
  if (mine?.optionIds.length) return `You voted for ${listWords(mine.optionIds.map((k) => optionLabel(d, k)))}`;
  if (closed || !d.you.canVote) return null;
  return d.closes_at ? `Vote by ${when(d.closes_at)}` : "Open for your vote";
}

/**
 * Whether the decision is waiting on the caller's vote: open, theirs to vote on,
 * and not yet voted (a ballot: some unit of theirs has not). Lists and the
 * decision's page show a `Vote` button then (docs/plan-ux-rollout.md W1.5).
 */
export function awaitsYourVote(d: Pick<DecisionItem, "status" | "kind" | "you">): boolean {
  if (d.status !== "open" || !d.you.canVote) return false;
  if (d.kind === "ballot") return d.you.units.some((u) => !u.vote && u.canVote);
  return !d.you.mine?.optionIds.length;
}

/** "Closes Thu, Aug 7", "Closed Thu, Aug 7", "No deadline". */
export function deadlineWords(d: Pick<DecisionItem, "status" | "closes_at" | "closed_at">, when: DateWords): string {
  if (d.status === "closed") {
    const at = d.closed_at ?? d.closes_at;
    return at ? `Closed ${when(at)}` : "Closed";
  }
  return d.closes_at ? `Closes ${when(d.closes_at)}` : "No deadline";
}

export interface VoteConfirm {
  readonly title: string;
  readonly body: string;
  readonly confirmLabel: string;
  /** The full new choice to send. */
  readonly optionIds: string[];
  /** Nothing would change: send nothing. */
  readonly unchanged: boolean;
}

/**
 * What the confirm dialog says before a vote: the choice, the unit (when the
 * caller owns more than one) and, when the unit has voted, what it is changing
 * from and who set it. On a multiple-choice poll a tap adds or removes one
 * option from the caller's choices.
 */
export function voteConfirm(d: DecisionItem, optionKey: string, unitId: string | null): VoteConfirm {
  const label = quote(optionLabel(d, optionKey));
  if (d.kind === "ballot") {
    const unit = d.you.units.find((u) => u.unitId === unitId) ?? d.you.units[0] ?? null;
    const many = d.you.units.length > 1;
    const forUnit = unit && many ? ` for ${unitWords(unit)}` : "";
    const rule = "Any current owner of the unit may change it until voting closes. A ballot vote cannot be withdrawn.";
    if (unit?.vote) {
      if (unit.vote.optionId === optionKey) {
        return { title: `Your unit already voted for ${label}`, body: rule, confirmLabel: "OK", optionIds: [optionKey], unchanged: true };
      }
      const from = quote(optionLabel(d, unit.vote.optionId));
      const by = unit.vote.castBy ? `, set by ${unit.vote.castBy}` : "";
      return {
        title: `Change ${many && unit ? `${unitWords(unit)}'s` : "your unit's"} vote to ${label}?`,
        body: `It stands at ${from}${by}. The unit's other owners are told. ${rule}`,
        confirmLabel: "Change vote",
        optionIds: [optionKey],
        unchanged: false,
      };
    }
    return {
      title: `Vote for ${label}${forUnit}?`,
      body: `This is ${many && unit ? `${unitWords(unit)}'s` : "your unit's"} one vote, and the unit's other owners are told. ${rule}`,
      confirmLabel: "Cast vote",
      optionIds: [optionKey],
      unchanged: false,
    };
  }

  const mine = d.you.mine?.optionIds ?? [];
  const rule = "You can change or withdraw it until the poll closes.";
  if (d.allow_multiple) {
    const has = mine.includes(optionKey);
    const next = has ? mine.filter((k) => k !== optionKey) : [...mine, optionKey];
    return {
      title: has ? `Remove ${label} from your choices?` : `Add ${label} to your choices?`,
      body: next.length ? `Your choices would be ${listWords(next.map((k) => quote(optionLabel(d, k))))}. ${rule}` : `That withdraws your vote. ${rule}`,
      confirmLabel: has ? (next.length ? "Remove" : "Withdraw vote") : "Add",
      optionIds: next,
      unchanged: false,
    };
  }
  if (mine.includes(optionKey)) {
    return { title: `Withdraw your vote for ${label}?`, body: rule, confirmLabel: "Withdraw vote", optionIds: [], unchanged: false };
  }
  if (mine.length) {
    return {
      title: `Change your vote to ${label}?`,
      body: `You voted for ${quote(optionLabel(d, mine[0]!))}. ${rule}`,
      confirmLabel: "Change vote",
      optionIds: [optionKey],
      unchanged: false,
    };
  }
  return { title: `Vote for ${label}?`, body: rule, confirmLabel: "Vote", optionIds: [optionKey], unchanged: false };
}

/** A log row in words: "Jane Ames changed it to “Option B”". */
export function logWords(d: Pick<DecisionItem, "options">, row: UnitVoteOut["log"][number]): string {
  const who = row.by ?? "An owner";
  const what = listWords(row.optionIds.map((k) => quote(optionLabel(d, k))));
  if (row.action === "withdrawn") return `${who} withdrew the vote`;
  return row.action === "changed" ? `${who} changed it to ${what}` : `${who} voted for ${what}`;
}

/** A share of the vote for a result bar: whole percent of the weight that voted. */
export function sharePercent(weight: number, weightVoted: number): number {
  return weightVoted > 0 ? Math.round((weight / weightVoted) * 100) : 0;
}

// ── The editor's deadline field ─────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");

/** An ISO instant as the date-time field's local "YYYY-MM-DDTHH:mm"; "" for none. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The date-time field's local value as an ISO instant; null for blank or junk. A date alone means the end of that day. */
export function fromLocalInput(value: string | null | undefined): string | null {
  const v = String(value ?? "").trim();
  if (!v) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T23:59` : v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
