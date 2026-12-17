/**
 * Background learning, the pure parts (docs/plan-ai-companion.md §3.9, §8).
 *
 * What nobody asked for, the assistant's recap of a quiet conversation and its
 * nightly pass, is paid by the platform, under a daily ceiling per community
 * and a switch. The ceiling is in credits (1,000 credits = $1) per UTC day,
 * counted at the platform's own cost: what the batch would have cost with no
 * margin. Empty means 40 credits for each active staff member; 0 stops it.
 *
 * Pure: no Directus, no H3, no clock (callers pass `now`).
 */
import { featureIsOn } from "../features/feature-state";
import { aboutResident, cleanFact, looksLikeSecret, ABOUT_TYPES, type AboutType } from "./memory";

/** The default ceiling for each active staff member, per UTC day ($0.04). */
export const BACKGROUND_CREDITS_PER_STAFF_DAY = 40;

/** A conversation is quiet this long after its last message. */
export const QUIET_AFTER_MS = 45 * 60 * 1000;
/** ...and is not chased once its last message is older than this. */
export const QUIET_WITHIN_MS = 24 * 60 * 60 * 1000;
/** Conversations one community adds to a run, so a burst cannot run away. */
export const MAX_PER_ORG_PER_RUN = 20;
/** Facts one conversation may save. */
export const LEARN_MAX_FACTS = 3;
/** A batch that has not ended after this is dropped. */
export const BATCH_GIVE_UP_MS = 26 * 60 * 60 * 1000;
/** A conversation whose batches failed this many times since its last message is left alone, except for the nightly pass. */
export const MAX_FAILED_TRIES = 2;

/** The org fields a verdict reads (plus the feature fields `readOrgsWithFeatures` adds). */
export const BACKGROUND_ORG_FIELDS = ["ai_memory_enabled", "ai_background_enabled", "ai_background_daily_cap", "is_demo"] as const;

/**
 * The org's ceiling today: its own number when set (0 or more), else the default
 * for its active staff. Empty and unset are the same.
 */
export function backgroundDailyCap(field: number | string | null | undefined, activeStaff: number): number {
  const own = field == null || field === "" ? NaN : Number(field);
  if (Number.isFinite(own) && own >= 0) return Math.floor(own);
  return BACKGROUND_CREDITS_PER_STAFF_DAY * Math.max(0, Math.floor(activeStaff || 0));
}

/** True when the field is empty, so the default (which needs the staff count) applies. */
export const capIsDefault = (field: unknown): boolean => {
  if (field == null || field === "") return true;
  const n = Number(field);
  return !Number.isFinite(n) || n < 0;
};

export type BackgroundWhy = "demo" | "ai_off" | "memory_off" | "background_off" | "ceiling";

export interface BackgroundVerdict {
  allowed: boolean;
  why?: BackgroundWhy;
  cap: number;
  spentToday: number;
  /** Credits still free today (0 when not allowed). */
  left: number;
}

/**
 * The three switches, in the order a person would name them: the community's AI
 * (the assistant feature, under the AI master and the operator's lock), its
 * memory, its background learning. Null when all are on. Unset reads as on.
 */
export function switchOff(org: Record<string, any> | null | undefined): Exclude<BackgroundWhy, "ceiling"> | null {
  if (!org) return "ai_off";
  // The platform pays, and a demo community would cost money every night.
  if (org.is_demo === true) return "demo";
  if (!featureIsOn(org as any, "ai_ask")) return "ai_off";
  if (org.ai_memory_enabled === false) return "memory_off";
  if (org.ai_background_enabled === false) return "background_off";
  return null;
}

/** The verdict from the switches and the day's numbers. Pure. */
export function verdictOf(args: { off: BackgroundWhy | null; cap: number; spentToday: number }): BackgroundVerdict {
  const { cap, spentToday } = args;
  if (args.off) return { allowed: false, why: args.off, cap, spentToday, left: 0 };
  if (spentToday >= cap) return { allowed: false, why: "ceiling", cap, spentToday, left: 0 };
  return { allowed: true, cap, spentToday, left: cap - spentToday };
}

/** Midnight UTC of the day `now` falls in: where "today's" spend starts. */
export function backgroundDayStart(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
}

// ─── What the model is asked, and what of its answer is kept ─────────────────

export type LearnVia = "recap" | "nightly";

export interface LearnedFact {
  fact: string;
  kind: "fact" | "preference" | "instruction" | "decision";
  about_type: AboutType | null;
  about_label: string | null;
  money: boolean;
}

/** The structured answer the model is made to give (one forced tool call). */
export const RECAP_TOOL = {
  name: "save_recap",
  description: "Save a short recap of the conversation and any lasting facts the staff member stated.",
  input_schema: {
    type: "object" as const,
    properties: {
      recap: { type: "string", description: "Two short lines: what the conversation was about and where it ended. No greeting, no markup." },
      facts: {
        type: "array",
        description: "At most 3 lasting things the staff member SAID about the community, a vendor, a project, a meeting, a space or a document. Usually none.",
        items: {
          type: "object",
          properties: {
            fact: { type: "string", description: "One or two sentences that stand on their own a week from now." },
            kind: { type: "string", enum: ["fact", "preference", "instruction", "decision"] },
            about_type: { type: ["string", "null"], enum: [...ABOUT_TYPES, null] },
            about_label: { type: ["string", "null"], description: "The record's name; null when none." },
            money: { type: "boolean", description: "About prices, invoices, budgets, reserves or what someone owes." },
          },
          required: ["fact", "kind", "about_type", "about_label", "money"],
        },
      },
    },
    required: ["recap", "facts"],
  },
};

export const RECAP_SYSTEM = [
  "You read one conversation between a staff member of a homeowners association and its assistant, after it went quiet.",
  "Write a two-line recap and list any lasting facts the staff member themselves stated.",
  "Never record anything about a member, a household, a unit or a person's private life; only the community, vendors, projects, meetings, spaces and documents.",
  "Never record a password, a code, a card or account number.",
  "Skip anything already remembered, and anything that is only a question. When in doubt, save nothing.",
].join(" ");

const clip = (t: string, max: number) => {
  const v = String(t ?? "").replace(/\s+/g, " ").trim();
  return v.length > max ? `${v.slice(0, max - 1)}…` : v;
};

/** The one user message the model reads: what is already remembered, then the conversation. */
export function buildRecapPrompt(input: { today: string; person: string; rows: Array<{ role: string; content?: string | null }>; known: string[] }): string {
  const thread = input.rows
    .filter((r) => r.role === "user" || r.role === "assistant")
    .map((r) => `${r.role === "user" ? input.person.toUpperCase() : "ASSISTANT"}: ${clip(r.content ?? "", 600)}`)
    .join("\n");
  const known = input.known.length ? input.known.map((k) => `- ${clip(k, 200)}`).join("\n") : "(nothing)";
  return `Today is ${input.today}.\n\nALREADY REMEMBERED:\n${known}\n\nTHE CONVERSATION:\n${thread}`;
}

/** A rough size of that prompt, for the day's reservation. */
export const estimateInputTokens = (prompt: string): number => Math.ceil((RECAP_SYSTEM.length + prompt.length) / 3.5);
/** What the answer costs at most (the call's max_tokens). */
export const RECAP_MAX_OUTPUT_TOKENS = 600;

/**
 * What of a model's answer may be kept: the same refusals the chat tools make
 * (never about a resident, never a secret). A refused fact is dropped, not
 * rewritten; the recap goes on its own. Never throws on a bad shape.
 */
export function screenLearned(raw: unknown, max = LEARN_MAX_FACTS): { recap: string | null; facts: LearnedFact[]; refused: number } {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, any>) : {};
  let refused = 0;

  let recap: string | null = typeof obj.recap === "string" ? cleanFact(obj.recap) || null : null;
  if (recap && (looksLikeSecret(recap) || aboutResident({ fact: recap }))) {
    recap = null;
    refused += 1;
  }

  const facts: LearnedFact[] = [];
  for (const f of Array.isArray(obj.facts) ? obj.facts : []) {
    if (facts.length >= max) break;
    const fact = typeof f?.fact === "string" ? cleanFact(f.fact) : "";
    if (!fact) continue;
    const about_type = (ABOUT_TYPES as readonly string[]).includes(String(f?.about_type)) ? (String(f.about_type) as AboutType) : null;
    const about_label = typeof f?.about_label === "string" && f.about_label.trim() ? f.about_label.trim().slice(0, 200) : null;
    // The model's own about_type is read as it said it: a resident type is a refusal, not an "other".
    if (aboutResident({ about_type: f?.about_type, about_label, fact }) || looksLikeSecret(fact)) {
      refused += 1;
      continue;
    }
    // Never a money fact: a pass nobody watches cannot check the owner may read it back (C4 refuses it too).
    if (f?.money === true) {
      refused += 1;
      continue;
    }
    const kind = (["fact", "preference", "instruction", "decision"] as const).includes(f?.kind) ? f.kind : "fact";
    facts.push({ fact, kind, about_type, about_label: about_type ? about_label : null, money: false });
  }
  return { recap, facts, refused };
}

/**
 * Conversations opened on a record about a resident (a member, a household, a unit,
 * or a violation or request, which are about a household) are not recapped or
 * learned from at all: a recap of them would be about a resident.
 */
const RESIDENT_CONTEXT_TYPES = new Set(["member", "members", "household", "households", "unit", "units", "violation", "violations", "request", "requests", "ticket", "resident", "residents"]);
export const residentContext = (ctx: unknown): boolean =>
  RESIDENT_CONTEXT_TYPES.has(String((ctx as any)?.entityType ?? "").trim().toLowerCase());

/** The custom id of one request in a batch: the conversation it is about. */
export const batchCustomId = (conversationId: string): string => `bg-${conversationId}`.slice(0, 64);
export const conversationOfCustomId = (customId: string): string | null => (customId.startsWith("bg-") ? customId.slice(3) : null);
