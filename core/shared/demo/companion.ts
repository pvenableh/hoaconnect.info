/**
 * The demo communities' assistant companion (docs/plan-ai-companion.md, C12):
 * what the staff assistant remembers, the cards waiting for the demo admin,
 * and the lessons the admin's earlier decisions taught it.
 *
 *   ai_memories        four board memories (an instruction, a preference, a
 *                      decision, a vendor fact), two of the admin's own, and one
 *                      the assistant learned overnight, not yet reviewed, so
 *                      "Learned overnight" shows. None is about a resident, a
 *                      unit or money, and none carries a secret.
 *   ai_actions         up to four pending cards (one a letter, one tied to a
 *                      meeting, one to a project, one a scheduled meeting) and
 *                      nine decided ones, inserted with their final status:
 *                      three of four "Notify the board" skipped as not needed,
 *                      and the time changed on three of five scheduled meetings.
 *                      Nothing is run: no executor, no email, no draft.
 *   ai_person_profiles the admin's row, its lessons from computeLessons on the
 *                      decided cards above, so they match what the server builds.
 *
 * Two parts, as ./connections.ts:
 *
 *   planDemoCompanion()  — pure. Every row, with fixed ids (UUIDv5), so a re-run
 *                          finds what it wrote. Pending cards' dates move with
 *                          `now`, so they are patched, not duplicated.
 *   seedDemoCompanion()  — makes a demo community's rows exactly the plan:
 *                          removes the rows it does not name (what a visitor
 *                          taught or proposed), puts back what changed, writes
 *                          what is missing. A second run on the same day writes
 *                          nothing. Refuses a community that is not a demo.
 *
 * The nightly reset deletes projects and meetings, so the cards tied to them
 * are re-pointed at the new ones here, every night.
 */
import { spaceUuid } from "../../server/utils/space-ids";
import { computeLessons, type Lesson, type LessonRow } from "../ai/lessons";
import { buildProposalDisplay } from "../ai/proposal-display";
import { actionByKey } from "../ai/actions";
import type { ScenarioCtx } from "./scenario";

const qs = (o: Record<string, any>) =>
  "?" + Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))}`).join("&");

export interface CompanionTarget {
  orgId: string;
  orgName: string;
  adminUserId: string;
  now: Date;
  /** The record a card is tied to, when the demo has one. Null: the card is left out. */
  project: { id: string; title: string } | null;
  meeting: { id: string; title: string } | null;
}

type Row = Record<string, any>;

export interface CompanionPlan {
  memories: Row[];
  /** Pending cards, then decided ones. */
  actions: Row[];
  profile: Row;
  /** The rows the lessons were computed from, as the server reads them. */
  lessonRows: LessonRow[];
  lessons: Lesson[];
}

const id = (orgId: string, key: string) => spaceUuid(`demo-ai:${orgId}:${key}`);

const dayOf = (d: Date, plus: number) => new Date(d.getTime() + plus * 86_400_000);

export function planDemoCompanion(t: CompanionTarget): CompanionPlan {
  const { orgId, adminUserId: admin } = t;

  // ── Memories ──
  const memory = (key: string, row: Row): Row => ({
    id: id(orgId, `memory:${key}`),
    organization: orgId,
    user: null,
    about_type: null,
    about_id: null,
    about_label: null,
    money: false,
    taught_by: admin,
    written_by: "person",
    learned_via: "chat",
    status: "active",
    reviewed_at: null,
    ...row,
  });
  const memories: Row[] = [
    memory("board-notices", {
      kind: "instruction",
      fact: `Notices to residents go out on Thursday mornings, and the board is copied on any that mention a vote.`,
      about_type: "community",
      about_label: t.orgName,
    }),
    memory("board-voice", {
      kind: "preference",
      fact: `Keep notices short and in plain words, and sign them from the ${t.orgName.replace(/^the /i, "")} board.`,
      about_type: "community",
      about_label: t.orgName,
    }),
    memory("board-decision", {
      kind: "decision",
      fact: `The board agreed to take the gutter repair to a vote at its December meeting.`,
      ...(t.meeting ? { about_type: "meeting", about_id: t.meeting.id, about_label: t.meeting.title } : { about_type: "community", about_label: t.orgName }),
    }),
    memory("board-vendor", {
      kind: "fact",
      fact: `The pool service comes on Tuesdays and needs the pool gate propped open.`,
      about_type: "vendor",
      about_label: "Pool service",
    }),
    memory("me-summary", {
      user: admin,
      kind: "preference",
      fact: `I like a short summary first, then the details.`,
      about_type: "community",
      about_label: t.orgName,
    }),
    memory("me-requests", {
      user: admin,
      kind: "instruction",
      fact: `Remind me to read the open requests before each board meeting.`,
      about_type: "community",
      about_label: t.orgName,
    }),
    // What the nightly pass wrote: the assistant's words, the admin's own, not yet reviewed.
    memory("me-overnight", {
      user: admin,
      kind: "fact",
      fact: `Board meetings have run long lately, so keeping the agenda to four items works better.`,
      about_type: "community",
      about_label: t.orgName,
      written_by: "assistant",
      learned_via: "nightly",
    }),
  ];

  // ── Cards ──
  const card = (key: string, actionType: string, payload: Row, extra: Row): Row => {
    const def = actionByKey(actionType);
    const display = buildProposalDisplay(actionType, payload);
    if (!def || !display) throw new Error(`demo companion: unknown action ${actionType}`);
    return {
      id: id(orgId, `card:${key}`),
      organization: orgId,
      action_type: actionType,
      status: "pending",
      category: def.category,
      risk: def.risk,
      outbound: def.outbound,
      payload,
      preview: display.preview,
      title: display.title,
      entity_type: null,
      entity_id: null,
      requested_by: admin,
      approved_by: null,
      result: null,
      feedback: null,
      ...extra,
    };
  };

  const workshopAt = dayOf(t.now, 21);
  workshopAt.setUTCHours(18, 0, 0, 0);
  const taskDue = dayOf(t.now, 7).toISOString().slice(0, 10);

  const pending: Row[] = [
    card("wait-notify", "notify_board", {
      subject: "The December meeting packet is ready",
      body: "The packet for the December board meeting is ready to read. Please look over the budget draft before Thursday.",
    }, {}),
    card("wait-workshop", "schedule_meeting", {
      title: "Budget workshop",
      meeting_date: workshopAt.toISOString(),
      type: "special",
      location: "Lobby lounge",
      agenda: "Walk through the budget draft\nQuestions from the board",
    }, {}),
  ];
  if (t.meeting) {
    pending.push(
      card("wait-reminder", "send_email", {
        subject: `Reminder: ${t.meeting.title}`,
        audience: "all",
        body_html: `<p>This is a reminder that the ${t.meeting.title} is coming up. The agenda is on the community page. Everyone is welcome.</p>`,
      }, { entity_type: "meeting", entity_id: t.meeting.id }),
    );
  }
  if (t.project) {
    pending.push(
      card("wait-task", "create_task", {
        title: `Ask for a second quote on ${t.project.title}`,
        description: "Get one more quote before the board signs off on the work.",
        priority: "medium",
        due_date: taskDue,
        project_id: t.project.id,
      }, { entity_type: "project", entity_id: t.project.id }),
    );
  }

  // Decided: the demo admin's history. Order does not matter to the lessons:
  // each type has exactly as many cards as its window.
  const skipped = (key: string, n: number): Row =>
    card(`skip-notify-${key}`, "notify_board", {
      subject: `Board update ${n}`,
      body: "A short note to the board about where things stand.",
    }, { status: "rejected", approved_by: admin, feedback: { reason: "not_needed" } });
  const sentNote = card("sent-notify", "notify_board", {
    subject: "Board update 4",
    body: "A short note to the board about the next meeting.",
  }, { status: "executed", approved_by: admin, result: { seeded: true }, feedback: {} });

  const meeting = (key: string, n: number, edited: boolean): Row => {
    const proposed = `2026-0${n + 4}-1${n}T18:00:00.000Z`;
    const kept = `2026-0${n + 4}-1${n}T19:00:00.000Z`;
    return card(`meet-${key}`, "schedule_meeting", {
      title: `Committee meeting ${n}`,
      meeting_date: edited ? kept : proposed,
      type: "committee",
      location: "Lobby lounge",
      agenda: "Updates from the committee",
    }, {
      status: "executed",
      approved_by: admin,
      result: { seeded: true },
      feedback: edited ? { edits: [{ field: "meeting_date", from: proposed, to: kept }] } : {},
    });
  };

  const decided: Row[] = [
    skipped("a", 1),
    skipped("b", 2),
    skipped("c", 3),
    sentNote,
    meeting("a", 1, true),
    meeting("b", 2, true),
    meeting("c", 3, true),
    meeting("d", 4, false),
    meeting("e", 5, false),
  ];

  // Oldest first, so a server that orders by date reads the same window.
  const lessonRows: LessonRow[] = decided.map((r, i) => ({
    action_type: r.action_type,
    status: r.status,
    feedback: r.feedback,
    decided_at: new Date(t.now.getTime() - (decided.length - i) * 86_400_000).toISOString(),
  }));
  const lessons = computeLessons(lessonRows);

  return {
    memories,
    actions: [...pending, ...decided],
    profile: {
      id: id(orgId, "profile"),
      user: admin,
      organization: orgId,
      memory_enabled: true,
      lessons,
      sources: { forgotten: [] },
    },
    lessonRows,
    lessons,
  };
}

// ── Writing ──────────────────────────────────────────────────────────────────

const JSON_FIELDS = new Set(["payload", "preview", "result", "feedback", "lessons", "sources"]);
const MEMORY_OWNED = ["organization", "user", "kind", "fact", "about_type", "about_id", "about_label", "money", "taught_by", "written_by", "learned_via", "status", "reviewed_at"];
const ACTION_OWNED = ["organization", "action_type", "status", "category", "risk", "outbound", "payload", "preview", "title", "entity_type", "entity_id", "requested_by", "approved_by", "result", "feedback"];
const PROFILE_OWNED = ["user", "organization", "memory_enabled", "lessons", "sources"];

/** A stored value as the plan states it: a text column hands JSON back as a string, a relation may be expanded. */
function norm(field: string, v: any): any {
  if (v === undefined) return null;
  if (typeof v === "string" && JSON_FIELDS.has(field)) {
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  }
  if (v && typeof v === "object" && !Array.isArray(v) && !JSON_FIELDS.has(field) && "id" in v) return String(v.id);
  return v;
}

/** Whether a stored row already says what the plan says. Key order in a JSON value does not matter. */
function same(a: any, b: any): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => same(a[k], b[k]));
}

export async function seedDemoCompanion(c: ScenarioCtx, t: { orgId: string; orgName: string; adminUserId: string }): Promise<void> {
  const { dx, dry, log } = c;
  const say = (m: string) => log(`  ${dry ? "(dry) " : ""}${m}`);
  const mut = async (label: string, method: "POST" | "PATCH" | "DELETE", endpoint: string, body?: unknown) => {
    say(label);
    if (dry) return null;
    return dx(endpoint, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  };

  log("  Assistant companion:");
  for (const [collection, field] of [["ai_memories", "fact"], ["ai_actions", "feedback"], ["ai_person_profiles", "lessons"]] as const) {
    try {
      await dx(`/fields/${collection}/${field}`);
    } catch {
      log(`  Assistant companion skipped: ${collection}.${field} does not exist here (pnpm create:ai-companion).`);
      return;
    }
  }
  // The guard: only a demo community, by its own flag.
  const orgRow = (await dx(`/items/hoa_organizations/${t.orgId}${qs({ fields: "id,is_demo" })}`))?.data;
  if (!orgRow || orgRow.is_demo !== true) throw new Error(`Refusing to seed the assistant companion on ${t.orgId}: not a demo org`);

  // The records the cards are tied to. The reset deletes and recreates them, so look them up each run.
  const recordOf = async (collection: string, title: string) => {
    const hit =
      (await c.findOne(collection, { organization: { _eq: t.orgId }, title: { _eq: title } }, "id,title")) ??
      (await c.findOne(collection, { organization: { _eq: t.orgId } }, "id,title"));
    return hit ? { id: String(hit.id), title: String(hit.title) } : null;
  };
  const project = await recordOf("hoa_projects", "Hallway repaint");
  const meeting = await recordOf("hoa_meetings", "December board meeting");

  const plan = planDemoCompanion({ ...t, now: c.now, project, meeting });
  if (!project) log("  no project here: its card is left out");
  if (!meeting) log("  no meeting here: its card is left out, and the decision memory is about the community");

  const sync = async (collection: string, owned: string[], rows: Row[], what: string) => {
    const have: Row[] = (await dx(`/items/${collection}${qs({ filter: { organization: { _eq: t.orgId } }, fields: ["id", ...owned].join(","), limit: -1 })}`))?.data ?? [];
    const planned = new Set(rows.map((r) => String(r.id)));
    const stray = have.filter((r) => !planned.has(String(r.id))).map((r) => String(r.id));
    if (stray.length) await mut(`${what}: remove ${stray.length} the demo did not make`, "DELETE", `/items/${collection}`, stray);
    let made = 0;
    for (const row of rows) {
      const found = have.find((r) => String(r.id) === String(row.id));
      if (!found) {
        made++;
        await mut(`${what}: + ${row.title ?? row.fact ?? row.id}`, "POST", `/items/${collection}`, { ...row, ...(collection === "ai_person_profiles" ? { date_built: c.now.toISOString() } : {}) });
        continue;
      }
      const drift = owned.filter((k) => !same(norm(k, found[k]), row[k]));
      if (drift.length)
        await mut(`${what}: put back ${drift.join(", ")} on ${row.title ?? row.fact ?? row.id}`, "PATCH", `/items/${collection}/${row.id}`, {
          ...Object.fromEntries(drift.map((k) => [k, row[k]])),
          ...(collection === "ai_person_profiles" && drift.includes("lessons") ? { date_built: c.now.toISOString() } : {}),
        });
    }
    if (!stray.length && !made) say(`${what}: as planned`);
  };

  await sync("ai_memories", MEMORY_OWNED, plan.memories, "memories");
  await sync("ai_actions", ACTION_OWNED, plan.actions, "cards");
  await sync("ai_person_profiles", PROFILE_OWNED, [plan.profile], "profile");
}
