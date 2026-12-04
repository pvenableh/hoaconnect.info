/**
 * The demo community's Ideas board (docs/spec-ideas.md, Build order 6 and
 * Decided 13): nine ideas on Harborview Lofts across every status, so a visitor
 * opening Ideas sees the whole loop — new, under review, put to a vote (an OPEN
 * poll), approved with its project, not going ahead, done, an anonymous one, one
 * with an open report (the runners' "Reported ideas" strip) and one hidden.
 *
 * Two parts:
 *
 *   planDemoIdeas()  — pure. Every row the board needs, with fixed ids (UUIDv5,
 *                      the ideas namespace), so a re-run finds what it wrote.
 *                      History rows use `ideaStatusEventId` exactly as the
 *                      status route does, and each outcome's Ledger row comes
 *                      from `buildIdeaOutcomeEntry`, the route's own builder,
 *                      so the timeline and the Ledger agree.
 *   seedDemoIdeas()  — reconciles the demo org with the plan: writes what is
 *                      missing, puts back what visitors changed on a seeded
 *                      idea (status, supports, reports, comments), drops what
 *                      they added to one. Ledger rows are append-only: only a
 *                      missing outcome is added, matched by (event, idea id).
 *
 * The seed runs under tsx (scripts/seed-demo.ts) as well as in Nitro (the
 * nightly reset), with the admin token over REST, so it cannot call the
 * server's `storeIdeaImage`. The two photos are stored as it stores one: the
 * demo's hero photo re-encoded to JPEG (a Directus transform), in the
 * community's Records › Ideas folder, marked `record-idea`, uploaded by the
 * idea's author and counted toward the community's storage.
 *
 * Nothing here notifies anyone: a seed is not news.
 */
import { DEFAULT_IDEA_CATEGORIES, planCategorySeed } from "../ideas/categories";
import { ideaDecisionDraft, ideaProjectDraft } from "../ideas/loop";
import { hideEventNote } from "../ideas/moderation";
import { categorySeedName, type IdeaReportReason, type IdeaStatus } from "../ideas/records";
import { decideStatusChange, ideaLedgerOutcome } from "../ideas/status";
import type { LedgerActor, LedgerEntry } from "../ledger/entry";
import { buildIdeaOutcomeEntry } from "../ledger/entries";
import { RECORD_FILE_MARKS } from "../records/files";
import { decisionOptionId } from "../../server/utils/decision-ids";
import { ideaCategorySeedId, ideaReportId, ideaStatusEventId, ideaSupportId, ideaUuid } from "../../server/utils/idea-ids";
import { PERSONAS, personaEmail, type Persona, type ScenarioCtx } from "./scenario";

const DAY = 86_400_000;

/** A seeded person: a persona login, or the demo admin. */
export type DemoIdeaWho = Persona["key"] | "admin";

interface DemoMove {
  readonly to: IdeaStatus;
  /** Days after the idea was shared. */
  readonly after: number;
  readonly note?: string;
  /** null: the decision opening moved it (no actor, as the open route writes). */
  readonly by: DemoIdeaWho | null;
}

export interface DemoIdeaDef {
  /** Stable: the idea's id is made from it. Never rename a key. */
  readonly key: string;
  readonly title: string;
  readonly body: string;
  /** A DEFAULT_IDEA_CATEGORIES key. */
  readonly category: string;
  readonly author: Persona["key"];
  readonly anonymous?: boolean;
  readonly daysAgo: number;
  readonly supporters?: readonly Persona["key"][];
  readonly moves?: readonly DemoMove[];
  readonly hidden?: { readonly reason: string; readonly by: DemoIdeaWho; readonly after: number };
  readonly reports?: readonly {
    readonly by: Persona["key"];
    readonly reason: IdeaReportReason;
    readonly details?: string;
    readonly after: number;
    /** `actioned` reports are the ones the hide resolved. */
    readonly status: "open" | "actioned";
  }[];
  /** How many photos (crops of the demo's hero photo). */
  readonly photos?: number;
  readonly decision?: { readonly title: string; readonly options: readonly string[]; readonly closesInDays: number };
  /** The project started from it, this many days after it was shared. */
  readonly project?: { readonly after: number };
  readonly comments?: readonly { readonly by: DemoIdeaWho; readonly body: string; readonly after: number }[];
}

export const DEMO_IDEAS: readonly DemoIdeaDef[] = [
  {
    key: "herb-garden",
    title: "Rooftop herb garden",
    body: "Planters along the north side of the pool deck with basil, mint and rosemary that anyone can pick.\n\nA few of us would water on a rota, and the irrigation line by the cabana could run a drip timer.",
    category: "amenities",
    author: "owner",
    daysAgo: 21,
    supporters: ["tenant", "board", "team"],
    moves: [
      { to: "under_review", after: 2, by: "board", note: "Checking the roof load with the building engineer first." },
      { to: "voting", after: 9, by: null },
    ],
    photos: 2,
    decision: { title: "Plant a rooftop herb garden?", options: ["Yes, plant it", "No, keep the deck as it is"], closesInDays: 7 },
    comments: [
      { by: "tenant", body: "Happy to water on weekends.", after: 3 },
      { by: "board", body: "The engineer says planters are fine along the north parapet.", after: 8 },
    ],
  },
  {
    key: "ev-chargers",
    title: "EV chargers in guest parking",
    body: "Two Level 2 chargers in the guest spaces by the ramp, billed per session through the app so the building is not paying for anyone's electricity.",
    category: "sustainability",
    author: "tenant",
    daysAgo: 40,
    supporters: ["owner", "board", "team"],
    moves: [
      { to: "under_review", after: 2, by: "board", note: "Getting quotes from two installers." },
      { to: "approved", after: 16, by: "board", note: "Approved at the November board meeting. The quote fits the reserve line for garage upgrades." },
    ],
    project: { after: 18 },
  },
  {
    key: "lobby-tile",
    title: "Replace the lobby carpet with tile",
    body: "The carpet by the mailroom is worn through. Porcelain tile would last and is easier to clean after rainy days.",
    category: "building",
    author: "team",
    daysAgo: 35,
    supporters: ["owner"],
    moves: [
      { to: "under_review", after: 4, by: "board" },
      { to: "declined", after: 12, by: "board", note: "The lobby refresh is in next year's reserve study. We'll come back to it then." },
    ],
  },
  {
    key: "potluck",
    title: "Monthly potluck in the resident lounge",
    body: "First Friday of each month, everyone brings a dish. A good way to meet the neighbours on other floors.",
    category: "social",
    author: "board",
    daysAgo: 60,
    supporters: ["tenant", "owner", "team", "manager"],
    moves: [
      { to: "approved", after: 3, by: "admin", note: "The lounge is booked for the first Friday of each month." },
      { to: "done", after: 30, by: "admin", note: "The first potluck was a hit: thirty neighbours came." },
    ],
  },
  {
    key: "garage-lighting",
    title: "Brighter lighting on the garage ramp",
    body: "The ramp down to level P2 is dark at night, and the corner by the bike room feels unsafe. Motion-sensor fixtures would fix it without lighting an empty garage all night.",
    category: "safety",
    author: "owner",
    anonymous: true,
    daysAgo: 8,
    supporters: ["tenant", "board"],
    moves: [{ to: "under_review", after: 1, by: "board", note: "Asked the electrician to price motion-sensor fixtures." }],
  },
  {
    key: "bike-stand",
    title: "Bike repair stand in the garage",
    body: "A wall-mounted stand with a pump and a few tools next to the bike racks.",
    category: "amenities",
    author: "tenant",
    daysAgo: 3,
    supporters: ["owner"],
  },
  {
    key: "package-lockers",
    title: "Package lockers in the lobby",
    body: "Smart lockers so deliveries are not stacked behind the front desk over the weekend.",
    category: "building",
    author: "owner",
    daysAgo: 1,
  },
  {
    key: "roof-vegetables",
    title: "Grow vegetables on the roof",
    body: "Tomatoes and peppers in raised beds on the pool deck.",
    category: "amenities",
    author: "team",
    daysAgo: 4,
    reports: [{ by: "tenant", reason: "duplicate", details: "Same as the rooftop herb garden that is being voted on.", after: 1, status: "open" }],
  },
  {
    key: "couch-sale",
    title: "Selling my old couch",
    body: "Grey three-seater, good condition, $100. Message me.",
    category: "other",
    author: "owner",
    daysAgo: 6,
    reports: [{ by: "board", reason: "spam", details: "A sale, not an idea for the building.", after: 0, status: "actioned" }],
    hidden: { reason: "Not an idea for the building. Post it in a channel instead.", by: "admin", after: 1 },
  },
];

// ── Ids ──────────────────────────────────────────────────────────────────────

export const demoIdeaId = (orgId: string, key: string) => ideaUuid(`demo-idea:${orgId}:${key}`);
export const demoIdeaDecisionId = (ideaId: string) => ideaUuid(`demo-idea-decision:${ideaId}`);
export const demoIdeaProjectId = (ideaId: string) => ideaUuid(`demo-idea-project:${ideaId}`);
const commentId = (ideaId: string, i: number) => ideaUuid(`demo-idea-comment:${ideaId}:${i}`);
const hideEventId = (ideaId: string) => ideaUuid(`demo-idea-hide:${ideaId}`);

/** Every seeded idea id of a community: the purge keeps these and removes visitors' ideas. */
export function demoIdeaIds(orgId: string): Set<string> {
  return new Set(DEMO_IDEAS.map((d) => demoIdeaId(orgId, d.key)));
}

// ── The plan (pure) ──────────────────────────────────────────────────────────

export interface DemoPerson {
  readonly user: string;
  /** The hoa_members row; supports are by member. */
  readonly member: string;
  readonly name: string;
  readonly email: string | null;
}

export interface DemoIdeaPlan {
  readonly key: string;
  readonly idea: Record<string, any> & { id: string };
  /** user_created and date_created: written in a second request, as Directus stamps its own on create. */
  readonly stamps: { user_created: string; date_created: string };
  readonly events: Record<string, any>[];
  readonly supports: Record<string, any>[];
  readonly reports: Record<string, any>[];
  readonly comments: Record<string, any>[];
  readonly decision: { row: Record<string, any> & { id: string }; options: Record<string, any>[] } | null;
  readonly project: (Record<string, any> & { id: string }) | null;
  readonly ledger: LedgerEntry[];
  readonly photos: number;
  readonly author: DemoPerson;
}

const plus = (iso: string, days: number) => {
  const d = new Date(Date.parse(iso) + days * DAY);
  d.setUTCHours(15, 0, 0, 0);
  return d.toISOString();
};

/**
 * Every row of the demo's board. `createdAt` is each idea's date_created as
 * it stands (a re-run keeps the first run's dates, so every history id stays
 * the same); a new idea gets `now − daysAgo`.
 */
export function planDemoIdeas(input: {
  readonly orgId: string;
  readonly orgName: string | null;
  readonly now: Date;
  readonly people: Readonly<Record<DemoIdeaWho, DemoPerson>>;
  readonly createdAt?: Readonly<Record<string, string | null | undefined>>;
}): DemoIdeaPlan[] {
  const { orgId, people } = input;
  const label = (key: string) => DEFAULT_IDEA_CATEGORIES.find((c) => c.key === key)?.label ?? null;
  const actor = (who: DemoIdeaWho): LedgerActor => ({ userId: people[who].user, name: people[who].name, email: people[who].email });

  return DEMO_IDEAS.map((def) => {
    const id = demoIdeaId(orgId, def.key);
    const created = input.createdAt?.[def.key] || plus(input.now.toISOString(), -def.daysAgo);
    const author = people[def.author];
    const decisionId = def.decision ? demoIdeaDecisionId(id) : null;
    const projectId = def.project ? demoIdeaProjectId(id) : null;

    // The history, in the order the routes would have written it.
    let status: IdeaStatus = "submitted";
    let since = created;
    let note: string | null = null;
    const events: Record<string, any>[] = [];
    const ledger: LedgerEntry[] = [];
    let votingAt: string | null = null;
    for (const m of def.moves ?? []) {
      const at = plus(created, m.after);
      const checked = decideStatusChange({ from: status, to: m.to, note: m.note, hasDecision: !!decisionId, source: m.to === "voting" ? "decision_open" : "run" });
      if (!checked.ok) throw new Error(`demo idea ${def.key}: ${status} → ${m.to} refused (${"reason" in checked ? checked.reason : "?"})`);
      events.push({ id: ideaStatusEventId(id, status, m.to, since), idea: id, organization: orgId, from_status: status, to_status: m.to, note: checked.note, actor: m.by ? people[m.by].user : null, at });
      if (ideaLedgerOutcome(status, m.to) && m.by) {
        const entry = buildIdeaOutcomeEntry({
          organizationId: orgId,
          organizationName: input.orgName,
          idea: {
            ideaId: id,
            title: def.title,
            category: label(def.category),
            supportCount: def.supporters?.length ?? 0,
            decision: decisionId && def.decision ? { id: decisionId, title: def.decision.title } : null,
            // An outcome comes before the project it starts.
            project: null,
          },
          from: status,
          to: m.to,
          note: checked.note,
          actor: actor(m.by),
          occurredAt: at,
          previous: { note, at: since },
        });
        if (entry) ledger.push(entry);
      }
      if (m.to === "voting") votingAt = at;
      status = m.to;
      since = at;
      note = checked.note;
    }
    if (def.hidden) {
      events.push({ id: hideEventId(id), idea: id, organization: orgId, from_status: status, to_status: status, note: hideEventNote(def.hidden.reason), actor: people[def.hidden.by].user, at: plus(created, def.hidden.after) });
    }

    const comments = (def.comments ?? []).map((c, i) => ({
      id: commentId(id, i),
      status: "published",
      target_collection: "hoa_ideas",
      target_id: id,
      organization: orgId,
      parent_comment: null,
      body: `<p>${c.body}</p>`,
      is_internal: false,
      user_created: people[c.by].user,
      date_created: plus(created, c.after),
    }));

    let decision: DemoIdeaPlan["decision"] = null;
    if (def.decision && decisionId) {
      const draft = ideaDecisionDraft({ title: def.title, body: def.body });
      decision = {
        row: {
          id: decisionId,
          organization: orgId,
          kind: "poll",
          status: "open",
          title: def.decision.title,
          description: draft.description,
          body: draft.body,
          opened_at: votingAt ?? since,
          closes_at: plus(input.now.toISOString(), def.decision.closesInDays),
          closed_at: null,
          user_created: people.admin.user,
        },
        options: def.decision.options.map((labelText, i) => ({ id: decisionOptionId(decisionId, `o${i + 1}`), key: `o${i + 1}`, label: labelText, sort: i + 1, poll: decisionId, organization: orgId, tags: [] })),
      };
    }

    const project =
      def.project && projectId
        ? { id: projectId, organization: orgId, ...ideaProjectDraft({ title: def.title, body: def.body }), user_created: people.admin.user, date_created: plus(created, def.project.after) }
        : null;

    return {
      key: def.key,
      idea: {
        id,
        organization: orgId,
        title: def.title,
        body: def.body,
        category: ideaCategorySeedId(categorySeedName(orgId, def.category)),
        status,
        status_note: note,
        status_changed_at: since,
        is_anonymous: !!def.anonymous,
        is_hidden: !!def.hidden,
        hidden_reason: def.hidden?.reason ?? null,
        decision: decisionId,
        project: projectId,
        support_count: def.supporters?.length ?? 0,
        comment_count: comments.length,
      },
      stamps: { user_created: author.user, date_created: created },
      events,
      supports: (def.supporters ?? []).map((who) => ({ id: ideaSupportId(id, people[who].member), idea: id, organization: orgId, member: people[who].member, user: people[who].user })),
      reports: (def.reports ?? []).map((r) => {
        const actioned = r.status === "actioned" && def.hidden;
        return {
          id: ideaReportId(id, people[r.by].user, 0),
          idea: id,
          organization: orgId,
          reporter: people[r.by].user,
          reason: r.reason,
          details: r.details ?? null,
          status: r.status,
          resolution_note: actioned ? def.hidden!.reason : null,
          resolved_by: actioned ? people[def.hidden!.by].user : null,
          resolved_at: actioned ? plus(created, def.hidden!.after) : null,
        };
      }),
      comments,
      decision,
      project,
      ledger,
      photos: def.photos ?? 0,
      author,
    };
  });
}

// ── Writing ──────────────────────────────────────────────────────────────────

export interface DemoIdeasCtx extends ScenarioCtx {
  /** Raw bytes of a Directus endpoint (an asset), with the admin token. */
  bytes: (endpoint: string) => Promise<Uint8Array>;
}

const qs = (o: Record<string, any>) =>
  "?" + Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))}`).join("&");

const IDEA_STATE_FIELDS = ["title", "body", "category", "status", "status_note", "status_changed_at", "is_anonymous", "is_hidden", "hidden_reason", "decision", "project", "support_count", "comment_count"] as const;
const sameValue = (a: unknown, b: unknown) => {
  const t = (v: unknown) => (v && typeof v === "object" && "id" in (v as any) ? (v as any).id : v);
  const x = t(a);
  const y = t(b);
  if (typeof x === "string" && typeof y === "string" && /^\d{4}-\d\d-\d\dT/.test(x) && /^\d{4}-\d\d-\d\dT/.test(y)) return Date.parse(x) === Date.parse(y);
  return (x ?? null) === (y ?? null);
};

/** Seed (or put back) the demo's Ideas board on one community. Throws on anything it cannot do; the caller logs and goes on. */
export async function seedDemoIdeas(c: DemoIdeasCtx, t: { orgId: string; adminUserId: string; heroImageId?: string | null }): Promise<void> {
  const { dx, findOne, dry, log, now } = c;
  const say = (m: string) => log(`  ${dry ? "(dry) " : ""}${m}`);
  const mut = async (label: string, method: "POST" | "PATCH" | "DELETE", endpoint: string, body?: unknown) => {
    say(label);
    if (dry) return null;
    return dx(endpoint, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  };
  const list = async (collection: string, filter: Record<string, any>, fields: string): Promise<any[]> =>
    (await dx(`/items/${collection}${qs({ filter, fields, limit: -1 })}`))?.data ?? [];

  log("  Ideas:");
  try {
    await dx(`/fields/hoa_ideas/id`);
  } catch {
    log("  Ideas skipped: hoa_ideas does not exist here (pnpm create:ideas).");
    return;
  }
  const orgRow = (await dx(`/items/hoa_organizations/${t.orgId}${qs({ fields: "id,name,is_demo,folder,storage_used_bytes" })}`))?.data;
  if (!orgRow || orgRow.is_demo !== true) throw new Error(`Refusing to seed ideas on ${t.orgId}: not a demo org`);

  // ── Who ──
  const people = {} as Record<DemoIdeaWho, DemoPerson>;
  const person = async (key: DemoIdeaWho, email: string, userId?: string) => {
    const user = userId ? { id: userId } : (await dx(`/users${qs({ filter: { email: { _eq: email } }, fields: "id", limit: 1 })}`))?.data?.[0];
    const member = await findOne("hoa_members", { organization: { _eq: t.orgId }, ...(userId ? { user: { _eq: userId } } : { email: { _eq: email } }) }, "id,first_name,last_name,email");
    if (!user?.id || !member?.id) return false;
    people[key] = { user: user.id, member: member.id, name: [member.first_name, member.last_name].filter(Boolean).join(" ") || "Community admin", email: member.email ?? email };
    return true;
  };
  for (const p of PERSONAS) {
    if (!(await person(p.key, personaEmail(p)))) {
      log(`  Ideas skipped: ${personaEmail(p)} has no login or membership here yet (the scenario makes them).`);
      return;
    }
  }
  if (!(await person("admin", "", t.adminUserId))) {
    log("  Ideas skipped: the demo admin has no membership here.");
    return;
  }

  // ── Categories: the defaults, as the first read seeds them ──
  const cats = await list("hoa_idea_categories", { organization: { _eq: t.orgId } }, "id,label");
  const seedRows = planCategorySeed(t.orgId, cats).map(({ seedName, ...row }) => ({ id: ideaCategorySeedId(seedName), ...row }));
  if (seedRows.length) await mut(`hoa_idea_categories: the ${seedRows.length} defaults`, "POST", "/items/hoa_idea_categories", seedRows);
  else {
    const have = new Set(cats.map((r) => String(r.id)));
    const taken = new Set(cats.map((r) => String(r.label).toLowerCase()));
    const used = new Set(DEMO_IDEAS.map((d) => d.category));
    DEFAULT_IDEA_CATEGORIES.forEach((d, i) => {
      const cid = ideaCategorySeedId(categorySeedName(t.orgId, d.key));
      if (!used.has(d.key) || have.has(cid)) return;
      // A visitor deleted it (it was unused then): put it back, renamed if its label is taken.
      const row = { id: cid, organization: t.orgId, label: taken.has(d.label.toLowerCase()) ? `${d.label} (demo)` : d.label, sort: 100 + i, archived: false as const };
      seedRows.push(row);
    });
    if (seedRows.length) await mut(`hoa_idea_categories: put back ${seedRows.length}`, "POST", "/items/hoa_idea_categories", seedRows);
  }

  // ── The plan, against the dates already written ──
  const ids = DEMO_IDEAS.map((d) => demoIdeaId(t.orgId, d.key));
  const existing = new Map((await list("hoa_ideas", { id: { _in: ids } }, `id,date_created,user_created,${IDEA_STATE_FIELDS.join(",")}`)).map((r) => [String(r.id), r]));
  const createdAt: Record<string, string | null> = {};
  for (const d of DEMO_IDEAS) createdAt[d.key] = existing.get(demoIdeaId(t.orgId, d.key))?.date_created ?? null;
  const plans = planDemoIdeas({ orgId: t.orgId, orgName: orgRow.name ?? null, now, people, createdAt });

  // Reconcile a child collection of the seeded ideas: drop rows that are not planned, add the missing ones.
  const reconcile = async (collection: string, filter: Record<string, any>, want: Record<string, any>[], what: string, patchKeys: string[] = []) => {
    const have = await list(collection, filter, ["id", ...patchKeys].join(","));
    const wanted = new Map(want.map((r) => [String(r.id), r]));
    const extra = have.filter((r) => !wanted.has(String(r.id))).map((r) => String(r.id));
    if (extra.length) await mut(`${collection}: remove ${extra.length} not in the demo`, "DELETE", `/items/${collection}`, extra);
    const haveById = new Map(have.map((r) => [String(r.id), r]));
    const missing = want.filter((r) => !haveById.has(String(r.id)));
    if (missing.length) await mut(`${collection}: + ${missing.length} ${what}`, "POST", `/items/${collection}`, missing);
    for (const r of want) {
      const h = haveById.get(String(r.id));
      if (!h) continue;
      const patch = Object.fromEntries(patchKeys.filter((k) => !sameValue(h[k], r[k])).map((k) => [k, r[k]]));
      if (Object.keys(patch).length) await mut(`${collection}: put back ${r.id}`, "PATCH", `/items/${collection}/${r.id}`, patch);
    }
    return missing;
  };

  for (const p of plans) {
    // The decision first (the idea links it): an OPEN poll with its two options.
    if (p.decision) {
      const { row, options } = p.decision;
      const have = (await list("hoa_polls", { id: { _eq: row.id } }, "id,status,closes_at,title"))[0];
      const { user_created, ...fields } = row;
      if (!have) {
        await mut(`hoa_polls: ${row.title} (open)`, "POST", "/items/hoa_polls", fields);
        if (!dry) await dx(`/items/hoa_polls/${row.id}`, { method: "PATCH", body: JSON.stringify({ user_created }) });
      } else if (have.status !== "open" || Date.parse(have.closes_at ?? "") < now.getTime() + DAY || have.title !== row.title) {
        await mut(`hoa_polls: reopen ${row.title}`, "PATCH", `/items/hoa_polls/${row.id}`, { status: "open", closes_at: row.closes_at, closed_at: null, title: row.title });
      }
      await reconcile("hoa_poll_options", { poll: { _eq: row.id } }, options, "options", ["label", "sort"]);
      // Each run reopens the vote: drop every vote on it, so a visitor can cast one.
      const votes = await list("hoa_poll_votes", { poll: { _eq: row.id } }, "id");
      if (votes.length) await mut(`hoa_poll_votes: clear ${votes.length} on ${row.title}`, "DELETE", "/items/hoa_poll_votes", votes.map((v) => v.id));
    }
    // The project (the nightly purge removes every demo project, so it comes back here).
    if (p.project) {
      const have = (await list("hoa_projects", { id: { _eq: p.project.id } }, "id"))[0];
      if (!have) {
        const { user_created, date_created, ...fields } = p.project;
        await mut(`hoa_projects: ${p.project.title}`, "POST", "/items/hoa_projects", fields);
        if (!dry) await dx(`/items/hoa_projects/${p.project.id}`, { method: "PATCH", body: JSON.stringify({ user_created, date_created }) });
      }
    }

    // The idea.
    const have = existing.get(p.idea.id);
    if (!have) {
      await mut(`hoa_ideas: ${p.idea.title} (${p.idea.status}${p.idea.is_hidden ? ", hidden" : ""}${p.idea.is_anonymous ? ", anonymous" : ""})`, "POST", "/items/hoa_ideas", p.idea);
      if (!dry) await dx(`/items/hoa_ideas/${p.idea.id}`, { method: "PATCH", body: JSON.stringify(p.stamps) });
    } else {
      const patch: Record<string, any> = Object.fromEntries(IDEA_STATE_FIELDS.filter((k) => !sameValue(have[k], p.idea[k])).map((k) => [k, p.idea[k]]));
      if (!sameValue(have.user_created, p.stamps.user_created)) patch.user_created = p.stamps.user_created;
      if (Object.keys(patch).length) await mut(`hoa_ideas: put back ${p.idea.title} (${Object.keys(patch).join(", ")})`, "PATCH", `/items/hoa_ideas/${p.idea.id}`, patch);
    }

    await reconcile("hoa_idea_events", { idea: { _eq: p.idea.id } }, p.events, "history rows");
    await reconcile("hoa_idea_supports", { idea: { _eq: p.idea.id } }, p.supports, "supports");
    await reconcile("hoa_idea_reports", { idea: { _eq: p.idea.id } }, p.reports, "reports", ["status", "resolution_note", "resolved_by", "resolved_at"]);
    const comments = p.comments.map(({ user_created, date_created, ...row }) => row);
    const added = await reconcile("hoa_comments", { target_collection: { _eq: "hoa_ideas" }, target_id: { _eq: p.idea.id } }, comments, "comments");
    if (!dry)
      for (const row of added) {
        const full = p.comments.find((x) => x.id === row.id)!;
        await dx(`/items/hoa_comments/${row.id}`, { method: "PATCH", body: JSON.stringify({ user_created: full.user_created, date_created: full.date_created }) });
      }

    // Photos, once: an idea that has its photos keeps them.
    if (p.photos && t.heroImageId) {
      const images = dry && !have ? [] : await list("hoa_ideas_images", { hoa_ideas_id: { _eq: p.idea.id } }, "id");
      if (!images.length) await addPhotos(c, { orgId: t.orgId, orgRow, ideaId: p.idea.id, authorUserId: p.author.user, heroImageId: t.heroImageId, count: p.photos, say });
    }
  }

  // ── The Ledger: each outcome once (append-only; matched by event and idea) ──
  const ledger = plans.flatMap((p) => p.ledger);
  const logged = await list("org_audit_log", { organization: { _eq: t.orgId }, event_type: { _in: [...new Set(ledger.map((e) => e.event_type))] } }, "event_type,payload");
  const seen = new Set(logged.map((r) => `${r.event_type}|${r.payload?.idea_id ?? ""}`));
  for (const e of ledger) {
    if (seen.has(`${e.event_type}|${(e.payload as any).idea_id}`)) continue;
    await mut(`org_audit_log: ${e.summary}`, "POST", "/items/org_audit_log", e);
  }
  log(`  ideas: ${plans.length} on the board (${plans.map((p) => p.idea.status + (p.idea.is_hidden ? "/hidden" : "")).join(", ")})`);
}

/** Crops of the hero photo, re-encoded to JPEG by Directus, as the image route stores a photo. */
const PHOTO_CROPS = [
  { width: 1600, height: 1067, fit: "cover", format: "jpg", quality: 80 },
  { width: 1200, height: 1200, fit: "cover", format: "jpg", quality: 80 },
];

async function addPhotos(
  c: DemoIdeasCtx,
  a: { orgId: string; orgRow: any; ideaId: string; authorUserId: string; heroImageId: string; count: number; say: (m: string) => void }
): Promise<void> {
  if (c.dry) {
    a.say(`hoa_ideas_images: ${a.count} photo(s) for ${a.ideaId}`);
    return;
  }
  const folder = await ideasFolder(c, a.orgRow);
  let added = 0;
  for (let i = 0; i < Math.min(a.count, PHOTO_CROPS.length); i++) {
    const crop = PHOTO_CROPS[i]!;
    const bytes = await c.bytes(`/assets/${a.heroImageId}${qs(Object.fromEntries(Object.entries(crop).map(([k, v]) => [k, String(v)])))}`);
    const form = new FormData();
    form.append("title", "idea-photo");
    form.append("description", RECORD_FILE_MARKS.idea);
    if (folder) form.append("folder", folder);
    form.append("file", new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }), "idea-photo.jpg");
    const fileId = (await c.dx("/files", { method: "POST", body: form }))?.data?.id;
    if (!fileId) throw new Error("photo upload returned no id");
    await c.dx(`/files/${fileId}`, { method: "PATCH", body: JSON.stringify({ uploaded_by: a.authorUserId }) });
    await c.dx("/items/hoa_ideas_images", { method: "POST", body: JSON.stringify({ hoa_ideas_id: a.ideaId, directus_files_id: fileId, sort: i + 1 }) });
    added += bytes.byteLength;
    a.say(`hoa_ideas_images: photo ${i + 1} (${Math.round(bytes.byteLength / 1024)} KB)`);
  }
  // Counted toward the community's storage, as addOrgStorageUsage does.
  const fresh = (await c.dx(`/items/hoa_organizations/${a.orgId}${qs({ fields: "storage_used_bytes" })}`))?.data;
  await c.dx(`/items/hoa_organizations/${a.orgId}`, { method: "PATCH", body: JSON.stringify({ storage_used_bytes: Math.max(0, (Number(fresh?.storage_used_bytes) || 0) + added) }) });
}

/** The community's Records › Ideas folder (STORAGE_TREE in org-storage.ts), made if missing. Null: the community has no root folder. */
async function ideasFolder(c: DemoIdeasCtx, orgRow: any): Promise<string | null> {
  const root = typeof orgRow.folder === "string" ? orgRow.folder : (orgRow.folder?.id ?? null);
  if (!root) return null;
  const child = async (parent: string, name: string): Promise<string> => {
    const found = ((await c.dx(`/folders${qs({ filter: { parent: { _eq: parent } }, fields: "id,name", limit: -1 })}`))?.data ?? []).find(
      (f: any) => String(f.name).toLowerCase() === name.toLowerCase()
    );
    if (found) return found.id;
    return (await c.dx("/folders", { method: "POST", body: JSON.stringify({ name, parent }) }))?.data?.id;
  };
  return child(await child(root, "Records"), "Ideas");
}

/**
 * The nightly purge: visitors' ideas on the demo communities, with their photos
 * (the seeded ones stay; the seed puts them back as they were). Returns how many
 * ideas it removed.
 */
export async function purgeVisitorIdeas(
  dx: (endpoint: string, options?: RequestInit) => Promise<any>,
  orgId: string,
  dry = false
): Promise<number> {
  const keep = demoIdeaIds(orgId);
  const rows: any[] = (await dx(`/items/hoa_ideas${qs({ filter: { organization: { _eq: orgId } }, fields: "id,images.directus_files_id", limit: -1 })}`))?.data ?? [];
  const gone = rows.filter((r) => !keep.has(String(r.id)));
  if (!gone.length || dry) return gone.length;
  const files = gone.flatMap((r) => (r.images ?? []).map((j: any) => (typeof j.directus_files_id === "string" ? j.directus_files_id : j.directus_files_id?.id)).filter(Boolean));
  await dx("/items/hoa_ideas", { method: "DELETE", body: JSON.stringify(gone.map((r) => String(r.id))) });
  if (files.length) await dx("/files", { method: "DELETE", body: JSON.stringify(files) }).catch(() => null);
  return gone.length;
}
