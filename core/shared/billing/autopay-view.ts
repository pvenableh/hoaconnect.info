/** What `GET /api/org/money/autopay` answers, and the owner's words for it (docs/spec-payments-owner.md §4). */
import type { AutopayScope } from "./autopay";
import { formatCalendarDay } from "../calendar-day";

export interface AutopayViewMethod {
  id: string;
  type: "card" | "us_bank_account";
  /** "Chase ••6789". */
  label: string;
  brand?: string | null;
  last4?: string | null;
  fee?: string;
  used?: number;
}

export interface AutopayView {
  eligible: boolean;
  on: boolean;
  memberId?: string;
  orgName?: string | null;
  methods?: AutopayViewMethod[];
  newFees?: { us_bank_account: string; card: string };
  method?: { id: string; type: "card" | "us_bank_account"; label: string } | null;
  scope?: AutopayScope;
  ceilingCents?: number | null;
  authorizedAt?: string | null;
  authorizationText?: string | null;
  next?: { runOn: string; subtotalCents: number; feeCents: number; totalCents: number; chargeIds: string[]; estimate?: boolean } | null;
  held?: "over_ceiling" | "waiting_notice" | null;
  lastRun?: { date: string; status: "succeeded" | "processing" | "failed"; totalCents: number; retryOn?: string | null } | null;
}

export const SCOPE_WORDS: Record<AutopayScope, string> = {
  dues: "Monthly dues and their late fees",
  all: "Everything you owe",
};

const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const day = (d: string) => formatCalendarDay(d, { month: "short", day: "numeric" }, d);

export const limitWords = (v: AutopayView): string => (v.ceilingCents ? money(v.ceilingCents) : "No limit");

export function nextWords(v: AutopayView): string {
  if (v.held === "over_ceiling") return `Over your ${money(v.ceilingCents ?? 0)} monthly limit: not charged`;
  if (v.held === "waiting_notice") return "Waiting: we'll email you the new amount 10 days before it's charged";
  if (!v.next) return "Nothing due yet";
  return `${day(v.next.runOn)} · ${v.next.estimate ? "about " : ""}${money(v.next.totalCents)}`;
}

export function lastWords(v: AutopayView, today: string): string | null {
  const r = v.lastRun;
  if (!r) return null;
  const how =
    r.status === "succeeded" ? "Received" : r.status === "processing" ? "On its way" : r.retryOn && r.retryOn >= today ? `Failed — we'll try again ${day(r.retryOn)}` : "Failed";
  return `${day(r.date)} · ${money(r.totalCents)} · ${how}`;
}
