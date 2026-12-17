/**
 * Suggested prompts: one table, two engines (docs/plan-ai-access.md §2.8,
 * §2.11, §3.5). With AI on a prompt is sent to whichever surface can answer
 * it (`models`); otherwise it runs its deterministic resolver: a stored fact, a
 * guided search, or a page.
 *
 * `promptReads` says which rows a caller's prompts may be built from: a count
 * the caller may not see is never read, so it can never show. `promptsFor`
 * applies the same rules again, so a fact handed in by mistake shows nothing.
 *
 * Entity prompts are filled from the record already on the page, so they need
 * no read and the client builds them itself.
 *
 * Pure: no Vue, no Directus, no clock.
 */
import { featureIsOn } from "../features/feature-state";
import type { Capability } from "../permissions";
import type { RoleContext } from "../roles/role-context";
import type { IntentId } from "../search/intents";
import { excerpt, plainText } from "../search/terms";

export type PromptEngine =
  /** A quick answer: guided search with the prompt's own text. */
  | { intent: IntentId }
  /** Guided search for these words. */
  | { search: string }
  /** An org-relative page. */
  | { to: string }
  /** The answer, read off the record on screen. */
  | { fact: string };

/** The surfaces whose model context can answer a prompt. */
export type PromptModel = "assistant" | "ask";

export interface AiPrompt {
  id: string;
  text: string;
  engine: PromptEngine;
  /** Empty: the records answer it better than a model that does not hold the figures. */
  models: PromptModel[];
}

export type PromptRole = Pick<RoleContext, "active" | "residency" | "hats" | "areas"> & {
  /** Actor hats, for the board office (`board_secretary`). */
  actors?: readonly string[];
};

export interface PromptFacts {
  /** `modules` and `feature_locks`, for the module gates. */
  org?: { modules?: unknown; feature_locks?: unknown } | null;
  meeting?: { title?: string | null } | null;
  announcement?: { id: string; web_slug?: string | null; subject?: string | null } | null;
  rule?: { title?: string | null } | null;
  document?: { title?: string | null } | null;
  pastDueUnits?: number;
  unminuted?: number;
  openRequests?: number;
  pendingChanges?: number;
  /** Where the first setup gap is fixed. */
  setupPath?: string | null;
}

/** The record a page is showing. */
export interface PromptEntity {
  type: string;
  id?: string;
  label?: string;
  record?: PromptRecord;
}

export interface PromptRecord {
  category?: string | null;
  status?: string | null;
  assignee?: string | null;
  updated?: string | null;
  due?: string | null;
  /** A meeting's date and time, already formatted. */
  when?: string | null;
  location?: string | null;
  agenda?: string | null;
  description?: string | null;
  /** Titles of the tasks not yet done. Absent: the page has not loaded them. */
  openTasks?: string[];
}

export type PromptRead = "pastDue" | "unminuted" | "openRequests" | "pendingChanges" | "setup" | "document";

const isAdmin = (r: PromptRole) => r.hats.admin;
const seated = (r: PromptRole) => r.active || isAdmin(r);
const isStaff = (r: PromptRole) => isAdmin(r) || r.hats.board || r.hats.manager;
const keepsMinutes = (r: PromptRole) =>
  seated(r) && (isAdmin(r) || !!r.actors?.includes("board_secretary") || r.areas.meetings.canWork);
const requestScope = (r: PromptRole): "all" | "violations" | null => {
  if (!seated(r)) return null;
  if (isAdmin(r) || r.areas.inquiries.canWork) return "all";
  return r.areas.violations.canWork ? "violations" : null;
};
const reviewsChanges = (r: PromptRole) => seated(r) && (isAdmin(r) || r.areas.directory.canWork);
const readsMoney = (r: PromptRole, caps: readonly Capability[]) => seated(r) && (isAdmin(r) || caps.includes("money:read"));

export const openRequestScope = requestScope;

/** The reads beyond the community facts that this caller's prompts may use. */
export function promptReads(role: PromptRole, capabilities: readonly Capability[]): Set<PromptRead> {
  const reads = new Set<PromptRead>();
  if (readsMoney(role, capabilities)) reads.add("pastDue");
  if (keepsMinutes(role)) reads.add("unminuted");
  if (requestScope(role)) reads.add("openRequests");
  if (reviewsChanges(role)) reads.add("pendingChanges");
  if (seated(role) && isAdmin(role)) reads.add("setup");
  if (seated(role) && isStaff(role)) reads.add("document");
  return reads;
}

export const MAX_PROMPTS = 6;

const clip = (s: unknown, n = 60): string => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const units = (n: number) => `${n} ${n === 1 ? "unit" : "units"}`;

const meetingsPath = (r: PromptRole) => (isAdmin(r) ? "/admin/meetings" : r.areas.meetings.canWork ? "/manage/meetings" : "/meetings");

interface Ctx {
  role: PromptRole;
  caps: readonly Capability[];
  facts: PromptFacts;
  on: (module: string) => boolean;
}

interface Entry {
  id: string;
  /** Page scopes (deriveRouteFocus) this belongs to; the dashboard shows all. */
  scopes: string[];
  build: (ctx: Ctx) => Omit<AiPrompt, "id"> | null;
}

const records = (text: string, engine: PromptEngine): Omit<AiPrompt, "id"> => ({ text, engine, models: [] });

const TABLE: Entry[] = [
  {
    id: "review_queue",
    scopes: ["people"],
    build: ({ role, facts }) => {
      const n = facts.pendingChanges ?? 0;
      return reviewsChanges(role) && n > 0 ? records(`What is waiting for my review? (${n})`, { to: "/admin/approvals" }) : null;
    },
  },
  {
    id: "past_due",
    scopes: ["money"],
    build: ({ role, caps, facts, on }) => {
      const n = facts.pastDueUnits ?? 0;
      return readsMoney(role, caps) && on("payments") && n > 0
        ? // P7: a quick answer now (intent past_due), so the assistant's router answers it free.
          { text: `Who is past due? (${units(n)})`, engine: { intent: "past_due" }, models: ["assistant"] }
        : null;
    },
  },
  {
    id: "reserve_fund",
    scopes: ["money"],
    build: ({ role, caps, on }) =>
      readsMoney(role, caps) && on("payments") && on("funds")
        ? // A quick answer (intent fund_balance): the balances from the fund rows, no model call.
          { text: "What is in the reserve fund?", engine: { intent: "fund_balance" }, models: ["assistant"] }
        : null,
  },
  {
    id: "missing_minutes",
    scopes: ["governance"],
    build: ({ role, facts, on }) => {
      const n = facts.unminuted ?? 0;
      return keepsMinutes(role) && on("meetings") && n > 0
        ? records(`Which meetings still need minutes? (${n})`, { to: meetingsPath(role) })
        : null;
    },
  },
  {
    id: "open_requests",
    scopes: ["requests"],
    build: ({ role, facts, on }) => {
      const n = facts.openRequests ?? 0;
      return requestScope(role) && on("requests") && n > 0
        ? { text: `Which requests are open? (${n})`, engine: { intent: "open_requests" }, models: ["assistant"] }
        : null;
    },
  },
  {
    id: "setup_gaps",
    scopes: ["settings"],
    build: ({ role, facts }) =>
      seated(role) && isAdmin(role) && facts.setupPath ? records("What is left to set up?", { to: facts.setupPath }) : null,
  },
  {
    id: "my_balance",
    scopes: ["money"],
    build: ({ role, on }) =>
      role.active && role.residency !== "none" && on("payments")
        ? records("What do I owe and when?", { intent: "my_balance" })
        : null,
  },
  {
    id: "next_meeting",
    scopes: ["governance"],
    build: ({ role, facts, on }) => {
      if (!seated(role) || !on("meetings") || !facts.meeting) return null;
      // The words must still name a meeting, or the quick answer would not match them.
      const title = clip(facts.meeting.title, 48);
      const text = /\bmeeting\b/i.test(title) ? `When is the ${title}?` : "When is the next meeting?";
      return { text, engine: { intent: "next_meeting" }, models: ["assistant"] };
    },
  },
  {
    id: "rule",
    scopes: ["documents"],
    build: ({ role, facts, on }) => {
      const title = clip(facts.rule?.title, 48);
      return seated(role) && on("rules") && title
        ? { text: `What do the rules say about ${title}?`, engine: { search: title }, models: ["assistant", "ask"] }
        : null;
    },
  },
  {
    id: "announcement",
    scopes: ["communications"],
    build: ({ role, facts, on }) => {
      const a = facts.announcement;
      return seated(role) && on("email") && a?.subject
        ? {
            text: `What was “${clip(a.subject)}” about?`,
            engine: { to: `/announcements/email/${encodeURIComponent(String(a.web_slug || a.id))}` },
            models: ["assistant"],
          }
        : null;
    },
  },
  {
    id: "document",
    scopes: ["documents"],
    build: ({ role, facts, on }) => {
      const title = clip(facts.document?.title);
      return seated(role) && isStaff(role) && on("documents") && title
        ? { text: `Summarize “${title}”`, engine: { search: title }, models: ["assistant", "ask"] }
        : null;
    },
  },
];

/** Always answerable from the records; they fill a community with little in it yet. */
const FALLBACKS: Entry[] = [
  {
    id: "file_request",
    scopes: ["requests"],
    build: ({ role, on }) =>
      seated(role) && on("requests") ? records("How do I file a maintenance request?", { intent: "file_request" }) : null,
  },
  {
    id: "find_documents",
    scopes: ["documents"],
    build: ({ role, on }) =>
      seated(role) && on("documents") ? records("Where are the governing documents?", { intent: "find_documents" }) : null,
  },
];
const MIN_PROMPTS = 3;

const ALL_SCOPES = new Set(["dashboard", "workspace"]);

function entityPrompts(entity: PromptEntity, ctx: Ctx): AiPrompt[] {
  const { on } = ctx;
  const r = entity.record ?? {};
  const label = String(entity.label ?? "").replace(/^#/, "").trim();
  const out: AiPrompt[] = [];
  const add = (id: string, text: string, engine: PromptEngine) => out.push({ id, text, engine, models: ["assistant"] });
  const rules = (subject: string) => {
    if (subject && (on("rules") || on("governing"))) add("covering_rule", "Which rule covers this?", { search: subject });
  };
  const sentence = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");
  const status = r.status ? `Status: ${r.status.replace(/_/g, " ")}.` : "";

  switch (entity.type) {
    case "request":
    case "violation":
    case "ticket": {
      // The page's record is loaded: say what it holds, including "nobody yet".
      if (entity.record) {
        add("assignee", "Who is assigned and since when?", {
          fact: sentence(
            r.assignee ? `Assigned to ${r.assignee}.` : "Nobody is assigned yet.",
            status,
            r.updated && `Last updated ${r.updated}.`,
          ),
        });
      }
      const reported = excerpt(plainText(r.description), [], 280);
      if (reported) add("reported", "What was reported?", { fact: reported });
      rules(r.category || label);
      break;
    }
    case "project": {
      if (r.openTasks) {
        const n = r.openTasks.length;
        add("open_work", "What is still open on this project?", {
          fact: n
            ? `${n} open ${n === 1 ? "task" : "tasks"}: ${r.openTasks.slice(0, 5).join(", ")}${n > 5 ? ", and more" : ""}.`
            : sentence("No open tasks.", status),
        });
      }
      if (entity.record) add("due", "When is it due?", { fact: sentence(r.due ? `Due ${r.due}.` : "No due date is set.", status) });
      rules(r.category || label);
      break;
    }
    case "meeting": {
      if (r.when) add("meeting_when", "When and where is this meeting?", { fact: [r.when, r.location].filter(Boolean).join(" · ") });
      const agenda = excerpt(plainText(r.agenda), [], 280);
      if (agenda) add("agenda", "What is on the agenda?", { fact: agenda });
      break;
    }
    case "member":
      if (label) add("member_records", "What do we have on this member?", { search: label });
      break;
    case "vendor":
      if (label) add("vendor_work", "What work has this vendor done?", { search: label });
      break;
    case "channel":
      if (label) add("channel_records", `What do our records say about ${label}?`, { search: label });
      break;
  }
  return out;
}

/** What the prompts line calls the thing on screen. */
export function promptNoun(entityType?: string | null): "request" | "project" | "meeting" | "page" {
  if (entityType === "request" || entityType === "violation" || entityType === "ticket") return "request";
  return entityType === "project" || entityType === "meeting" ? entityType : "page";
}

/**
 * The prompts for this caller: about the record on screen when there is one,
 * otherwise the community's, narrowed to the page's scope.
 */
export function promptsFor(
  role: PromptRole,
  capabilities: readonly Capability[],
  orgFacts: PromptFacts,
  scope?: string | null,
  entity?: PromptEntity | null,
): AiPrompt[] {
  const ctx: Ctx = { role, caps: capabilities, facts: orgFacts, on: (m) => featureIsOn(orgFacts.org, m) };
  if (entity?.type) return entityPrompts(entity, ctx);

  const inScope = (e: Entry) => !scope || ALL_SCOPES.has(scope) || e.scopes.includes(scope);
  const run = (entries: Entry[]) =>
    entries.filter(inScope).flatMap((e) => {
      const built = e.build(ctx);
      return built ? [{ id: e.id, ...built }] : [];
    });
  const out = run(TABLE);
  if (out.length < MIN_PROMPTS) out.push(...run(FALLBACKS).slice(0, MIN_PROMPTS - out.length));
  return out.slice(0, MAX_PROMPTS);
}

export type PromptAction = { ask: string } | { search: string } | { to: string } | { fact: string };

/**
 * What picking a prompt does. `model` is the surface the person is asking from
 * and may use, or null when the AI is off for them: then every prompt takes
 * its deterministic resolver, which needs no model and no credits.
 */
export function resolvePrompt(prompt: AiPrompt, model: PromptModel | null): PromptAction {
  if (model && prompt.models.includes(model)) return { ask: prompt.text };
  const engine = prompt.engine;
  if ("to" in engine) return { to: engine.to };
  if ("fact" in engine) return { fact: engine.fact };
  return { search: "intent" in engine ? prompt.text : engine.search };
}

/**
 * Picking this prompt asks the model, so it spends credits; a page, a fact or
 * guided search does not. The cost mark goes on exactly these.
 */
export function promptSpends(prompt: AiPrompt, model: PromptModel | null): boolean {
  return "ask" in resolvePrompt(prompt, model);
}
