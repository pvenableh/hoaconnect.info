/**
 * The demo scenario: everything the Harborview Lofts (`demo`) community needs so
 * that each of the six logins (docs/plan-unified-experience.md §5) opens to a
 * home that is full of believable things to look at and act on.
 *
 * Runs at the end of seedDemos(), so the nightly reset restores it. Idempotent:
 * every row is found by org and title first. Dates are relative to `now`.
 * DEMO DATA ONLY: the passwords below are throwaway and the accounts hold no
 * real person's data.
 *
 * Logins (all on the demo community): the existing demo admin, plus
 * demo-tenant / demo-owner / demo-board / demo-team / demo-manager @hoaconnect.info.
 */
import { computeEndDate, isWeekend } from "../projects/schedule";
import { getStateMeta } from "../../app/config/requestWorkflows";
import { demoLedgerEntries, demoLedgerKey } from "./ledger";

/**
 * A demo request's `status` and `metadata.workflow_state`, from the workflow
 * state. The app reads the state (`currentStateOf`); a row without one reads as
 * its workflow's first state whatever its status says.
 */
export function requestState(type: string, state: string): { status: string; metadata: { workflow_state: string } } {
  const meta = getStateMeta(type, state);
  if (!meta || meta.value !== state) throw new Error(`a ${type} request has no state "${state}"`);
  return { status: meta.status, metadata: { workflow_state: state } };
}

/** The Ledger events a vote writes: each decision, and the outcome once it passes. */
export const REOPENED_VOTE_EVENTS = ["money_decision", "expense_approved"] as const;

/**
 * The Ledger rows whose vote is gone: a decision or outcome written for an
 * approval that no longer has any decisions, because the reset reopened it or
 * the purge deleted it with a visitor's expense. `decided` holds the approvals
 * that still have one.
 */
export function ledgerRowsWithoutVotes(
  rows: readonly { id: string; event_type: string; payload?: { approval_id?: string } | null }[],
  decided: ReadonlySet<string>,
): string[] {
  const events = new Set<string>(REOPENED_VOTE_EVENTS);
  return rows
    .filter((r) => events.has(r.event_type) && !!r.payload?.approval_id && !decided.has(r.payload.approval_id))
    .map((r) => r.id);
}

export interface ScenarioCtx {
  dx: (endpoint: string, options?: RequestInit) => Promise<any>;
  findOne: (collection: string, filter: any, fields?: string) => Promise<any>;
  dry: boolean;
  log: (msg: string) => void;
  now: Date;
}

export interface Persona {
  key: "tenant" | "owner" | "board" | "team" | "manager";
  first: string;
  last: string;
  password: string;
  member_type: "tenant" | "owner" | null;
  directusRole: "HOA Member" | "Property Manager";
}

export const DEMO_DOMAIN = "hoaconnect.info";
export const PERSONAS: Persona[] = [
  { key: "tenant", first: "Tessa", last: "Tenant", password: "IPnjkRvXWOLUBp43Aa1!", member_type: "tenant", directusRole: "HOA Member" },
  { key: "owner", first: "Owen", last: "Owner", password: "rNv5btf0g7iU2jHaAa1!", member_type: "owner", directusRole: "HOA Member" },
  { key: "board", first: "Bea", last: "Board", password: "2pFAUMQtk5dnEOnvAa1!", member_type: "owner", directusRole: "HOA Member" },
  { key: "team", first: "Terry", last: "Team", password: "lgBXzIrpn8nWw3NtAa1!", member_type: "owner", directusRole: "HOA Member" },
  { key: "manager", first: "Max", last: "Manager", password: "Z3FJENmiACP670OWAa1!", member_type: null, directusRole: "Property Manager" },
];
/** The open decisions the Garage renovation page names (./pages.ts finds them by title). */
export const DEMO_BIKE_ROOM_POLL_TITLE = "Add a bike room?";
export const DEMO_OWNERS_POLL_TITLE = "Pay for the garage waterproofing from the reserves?";

export const personaEmail = (p: Persona) => `demo-${p.key}@${DEMO_DOMAIN}`;

const qs = (o: Record<string, any>) =>
  "?" + Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))}`).join("&");

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** Dates and ids a scenario row set is built from. Pure, so it is unit-tested. */
export function scenarioDates(now: Date) {
  const at = (days: number, hour = 12) => {
    const d = new Date(now.getTime() + days * DAY);
    d.setUTCHours(hour, 0, 0, 0);
    return d.toISOString();
  };
  const day = (days: number) => ymd(new Date(now.getTime() + days * DAY));
  const monthStart = (back: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
  return { at, day, monthStart };
}

/** One step of a demo project: days from today and working days long. */
interface DemoStep { title: string; status: "completed" | "active" | "scheduled"; start: number; days: number; type?: "phase" | "meeting" | "inspection" | "milestone"; approval?: "needs_approval" }

/** Each demo project's steps: one with a late step, one ahead, one done, one waiting on the board. */
const DEMO_PROJECT_STEPS: Record<string, DemoStep[]> = {
  "Hallway repaint": [
    { title: "Pick the colours", status: "completed", start: -40, days: 5 },
    { title: "Patch and prime", status: "completed", start: -28, days: 6 },
    { title: "Paint level 2", status: "active", start: -16, days: 5 },
    { title: "Paint level 3", status: "active", start: -4, days: 8 },
    { title: "Final walk-through", status: "scheduled", start: 12, days: 1, type: "milestone" },
  ],
  "Lobby refresh": [
    { title: "Collect three bids", status: "scheduled", start: 14, days: 8 },
    { title: "Board picks a bid", status: "scheduled", start: 30, days: 1, type: "meeting", approval: "needs_approval" },
    { title: "Order the furniture", status: "scheduled", start: 33, days: 15 },
    { title: "Install lighting and the mailroom shelf", status: "scheduled", start: 60, days: 6 },
    { title: "Lobby reopens", status: "scheduled", start: 74, days: 1, type: "milestone" },
  ],
  "Roof inspection": [
    { title: "Inspect the roof", status: "completed", start: -60, days: 2, type: "inspection" },
    { title: "Repair the flashing", status: "completed", start: -50, days: 4 },
    { title: "File the report", status: "completed", start: -32, days: 1, type: "milestone" },
  ],
  "Elevator modernization": [
    { title: "Get two quotes", status: "completed", start: -20, days: 10 },
    { title: "Board votes on the controller", status: "scheduled", start: 8, days: 1, type: "meeting", approval: "needs_approval" },
    { title: "Order the parts", status: "scheduled", start: 15, days: 20 },
    { title: "Replace the controller", status: "scheduled", start: 60, days: 25 },
    { title: "City inspection", status: "scheduled", start: 112, days: 1, type: "inspection" },
  ],
};

/** A demo project's step rows, in order, dated from today and never starting on a weekend. Pure, so it is unit-tested. */
export function demoProjectSteps(project: string, now: Date) {
  return (DEMO_PROJECT_STEPS[project] ?? []).map((s, i) => {
    const d = new Date(now.getTime() + s.start * DAY);
    while (isWeekend(d)) d.setUTCDate(d.getUTCDate() + 1);
    const event_date = ymd(d);
    return {
      title: s.title, status: s.status, type: s.type ?? "phase", sort: i + 1, event_date, duration_days: s.days,
      end_date: computeEndDate(event_date, s.days), is_milestone: s.type === "milestone", approval: s.approval ?? "none_needed",
    };
  });
}

/**
 * A demo poll's option rows (docs/spec-decisions.md, "The records"): keys
 * `o1`, `o2` … in order, as the vote rows and the ledger tally carry them.
 * Only the keys the poll does not hold yet, so a re-run adds nothing; the
 * routes match rows by key. Pure, so it is unit-tested.
 */
export function demoPollOptionRows(pollId: string, orgId: string, labels: readonly string[], existingKeys: Iterable<string> = []) {
  const have = new Set(existingKeys);
  return labels
    .map((label, i) => ({ key: `o${i + 1}`, label, sort: i + 1, poll: pollId, organization: orgId, tags: [] as string[] }))
    .filter((o) => !have.has(o.key));
}

/**
 * Owen's dues: ten months paid, this month's overdue (due on the 1st), next
 * month's due. Statuses are what the app writes: paid, overdue, active.
 */
export function ownerDues(now: Date, amount = 250) {
  const { monthStart } = scenarioDates(now);
  const rows: Array<{ title: string; due_date: string; status: "paid" | "overdue" | "active"; paid_at: string | null; amount: number }> = [];
  for (let back = 10; back >= -1; back--) {
    const due = monthStart(back);
    const label = due.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    const status = back >= 1 ? "paid" : back === 0 ? "overdue" : "active";
    rows.push({
      title: `Monthly dues — ${label}`,
      due_date: ymd(due),
      status,
      paid_at: status === "paid" ? new Date(due.getTime() + 3 * DAY).toISOString() : null,
      amount,
    });
  }
  return rows;
}

/** A one-page PDF with a title and a line of text, valid enough to open in any viewer. Pure. */
export function demoPdf(title: string, body: string): string {
  const esc = (t: string) => t.replace(/[\\()]/g, "\\$&");
  const stream = `BT /F1 20 Tf 72 720 Td (${esc(title)}) Tj 0 -32 Td /F1 12 Tf (${esc(body)}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

export async function seedScenario(c: ScenarioCtx, t: { orgId: string; adminUserId: string }): Promise<void> {
  const { dx, findOne, dry, log, now } = c;
  const { at, day } = scenarioDates(now);
  const org = { organization: t.orgId };

  const mut = async (label: string, method: "POST" | "PATCH", endpoint: string, body: unknown) => {
    if (dry) {
      log(`  (dry) ${label}`);
      return { data: { id: "DRY" } };
    }
    log(`  ${label}`);
    return dx(endpoint, { method, body: JSON.stringify(body) });
  };
  /** Create the row unless one with this title is already there; returns its id. */
  const ensure = async (collection: string, title: string, body: Record<string, any>, filterExtra: Record<string, any> = {}): Promise<string> => {
    const found = await findOne(collection, { organization: { _eq: t.orgId }, title: { _eq: title }, ...filterExtra });
    if (found) return found.id;
    return (await mut(`${collection}: ${title}`, "POST", `/items/${collection}`, { ...org, title, ...body }))?.data?.id ?? "DRY";
  };

  log("  Scenario (six logins):");

  // ── The five role logins ────────────────────────────────────────────────
  const roles = (await dx(`/roles${qs({ fields: "id,name", limit: 100 })}`))?.data || [];
  const roleId = (name: string) => roles.find((r: any) => r.name === name)?.id as string | undefined;
  const ids = {} as Record<Persona["key"], { user: string; member: string }>;
  for (const p of PERSONAS) {
    const email = personaEmail(p);
    const dRole = roleId(p.directusRole);
    if (!dRole) throw new Error(`role ${p.directusRole} not found`);
    let user = (await dx(`/users${qs({ filter: { email: { _eq: email } }, fields: "id", limit: 1 })}`))?.data?.[0];
    if (!user) user = (await mut(`user ${email}`, "POST", "/users", { email, password: p.password, first_name: p.first, last_name: p.last, role: dRole, status: "active" }))?.data;
    // The password here is the only one these logins have: put it back (and
    // un-suspend the account) every run, whatever was set by hand since.
    else if (!dry) await dx(`/users/${user.id}`, { method: "PATCH", body: JSON.stringify({ password: p.password, status: "active" }) });
    const manager = p.key === "manager";
    let member = await findOne("hoa_members", { organization: { _eq: t.orgId }, email: { _eq: email } }, "id,member_type");
    if (!member)
      member = (
        await mut(`member ${email}`, "POST", "/items/hoa_members", {
          ...org, user: user.id, role: dRole, first_name: p.first, last_name: p.last, email, member_type: p.member_type, status: "active",
          ...(manager
            ? { is_manager: true, manager_title: "Property Manager", manager_permissions: { inquiries: true, violations: true, directory: true, documents: true, communications: true, feedback: true, projects: true, responsibilities: true } }
            : {}),
        })
      )?.data;
    else if (!dry && member.member_type !== p.member_type) await dx(`/items/hoa_members/${member.id}`, { method: "PATCH", body: JSON.stringify({ member_type: p.member_type }) });
    ids[p.key] = { user: user?.id ?? "DRY", member: member?.id ?? "DRY" };

    if (p.key === "board" && (dry || !(await findOne("hoa_board_members", { hoa_member: { _eq: member.id } }))))
      await mut("board term (director)", "POST", "/items/hoa_board_members", { hoa_member: member.id, title: "director", status: "published", term_start: "2026-01-01" });
    if (p.key === "team")
      for (const area of ["documents", "feedback", "projects", "responsibilities"]) {
        if (!dry && (await findOne("hoa_area_grants", { organization: { _eq: t.orgId }, member: { _eq: member.id }, area: { _eq: area }, ends_at: { _null: true } }))) continue;
        await mut(`area grant ${area}`, "POST", "/items/hoa_area_grants", { ...org, member: member.id, area, starts_at: "2026-01-01T00:00:00.000Z", granted_by: t.adminUserId, holder_name: `${p.first} ${p.last}` });
      }
  }
  // Prove each login works with the password above, so a drifted account shows
  // up in the seed log instead of as a 401 on the sign-in page.
  if (!dry)
    for (const p of PERSONAS) {
      const email = personaEmail(p);
      try {
        await dx("/auth/login", { method: "POST", body: JSON.stringify({ email, password: p.password }) });
      } catch (e) {
        log(`  ! ${email} cannot sign in with its scenario.ts password: ${(e as Error).message}`);
      }
    }

  // ── Owner: a year of dues, one overdue, one due, a waiver waiting on the board ──
  const marker = "Demo scenario";
  let overdueCharge: string | null = null;
  // Each charge is billed on its owner's home (spec-payments-desk §17).
  const homeOf = async (member: string): Promise<string | null> => (await findOne("hoa_member_units", { member_id: { _eq: member } }, "unit_id"))?.unit_id ?? null;
  // Bea and Terry are owners too: paid up, with next month's dues coming.
  for (const who of ["board", "team"] as const)
    for (const d of ownerDues(now).map((x) => (x.status === "overdue" ? { ...x, status: "paid" as const, paid_at: new Date(Date.parse(x.due_date) + 2 * DAY).toISOString() } : x))) {
      if (await findOne("payment_requests", { organization: { _eq: t.orgId }, member: { _eq: ids[who].member }, title: { _eq: d.title } })) continue;
      const paid = d.status === "paid";
      await mut(`dues ${d.title} for ${who}`, "POST", "/items/payment_requests", {
        ...org, member: ids[who].member, unit: await homeOf(ids[who].member), request_type: "monthly_dues", title: d.title, status: d.status, amount: d.amount,
        amount_paid: paid ? d.amount : 0, amount_remaining: paid ? 0 : d.amount, due_date: d.due_date, paid_at: d.paid_at, source: "manual", notes: marker,
      });
    }
  const ownerHome = await homeOf(ids.owner.member);
  for (const d of ownerDues(now)) {
    const have = await findOne("payment_requests", { organization: { _eq: t.orgId }, member: { _eq: ids.owner.member }, title: { _eq: d.title } }, "id,status");
    if (have) {
      if (d.status === "overdue" && have.status === "overdue") overdueCharge = have.id;
      continue;
    }
    const paid = d.status === "paid";
    const row = (await mut(`dues ${d.title} (${d.status})`, "POST", "/items/payment_requests", {
      ...org, member: ids.owner.member, unit: ownerHome, request_type: "monthly_dues", title: d.title, status: d.status, amount: d.amount,
      amount_paid: paid ? d.amount : 0, amount_remaining: paid ? 0 : d.amount, due_date: d.due_date, paid_at: d.paid_at, source: "manual", notes: marker,
    }))?.data;
    if (d.status === "overdue") overdueCharge = row?.id ?? null;
  }

  // ── Tenant, owner, manager: requests, violations, questions ──
  // `state` is the workflow state (where the request stands); `status` is only
  // its coarse bucket, taken from the workflow so the two never disagree.
  const req = async (title: string, type: string, state: string, who: Persona["key"] | null, daysAgo: number, extra: Record<string, any> = {}) => {
    const created = at(-daysAgo, 14);
    const id = await ensure("hoa_requests", title, {
      type, ...requestState(type, state), priority: extra.priority ?? "normal", description: extra.description ?? null,
      ...(who ? { submitted_by: ids[who].user, member: ids[who].member } : { submitted_by: t.adminUserId }),
      ...(extra.updated ? { date_updated: at(-extra.updated, 16) } : {}),
    });
    // Directus stamps date_created on create; a PATCH sets the back-dated value
    // the queue's age and the response-time sparkline read.
    if (!dry && id !== "DRY") {
      const row = (await dx(`/items/hoa_requests/${id}${qs({ fields: "date_created" })}`))?.data;
      if (row && Date.parse(row.date_created) - Date.parse(created) > DAY)
        await dx(`/items/hoa_requests/${id}`, { method: "PATCH", body: JSON.stringify({ date_created: created, ...(extra.updated ? { date_updated: at(-extra.updated, 16) } : {}) }) });
    }
  };
  await req("Leaking kitchen faucet", "maintenance", "in_progress", "tenant", 6, { description: "Drips constantly under the sink in 4B.", priority: "high" });
  await req("Gate fob stopped working", "maintenance", "open", "tenant", 2, { description: "Side gate fob no longer opens the door." });
  await req("Question about guest parking", "question", "answered", "tenant", 15, { updated: 13 });
  await req("Hallway light out on level 3", "maintenance", "open", "owner", 4);
  await req("Trash bins left out past pickup", "violation", "reported", null, 9, { description: "Reported on Tuesday, bins at the curb overnight." });
  await req("Unapproved item on balcony railing", "violation", "cure_period", null, 12, { priority: "high" });
  await req("Garage door sensor is flaky", "maintenance", "in_progress", null, 7);
  await req("Pet policy question", "question", "asked", "owner", 1);
  const settled: Array<[string, number, number]> = [["Package room latch", 40, 38], ["Lobby thermostat", 34, 31], ["Pool gate squeak", 27, 24], ["Mail key replacement", 20, 17], ["Elevator inspection tag", 13, 11], ["Courtyard sprinkler", 8, 7], ["Recycling pickup question", 5, 4]];
  for (const [title, created, finished] of settled) await req(title, "maintenance", "resolved", null, created, { updated: finished });

  // ── The feed: announcements ──
  const ann = (title: string, content: string, daysAgo: number, pinned = false) =>
    ensure("hoa_announcements", title, { content, status: "published", announcement_type: "general", publish_date: at(-daysAgo, 9), is_pinned: pinned, target_audience: "all" });
  await ann("Welcome to Harborview Lofts", "Pay dues, send requests, vote in polls and see what is happening in the building, all in one place.", 30, true);
  const waterNotice = await ann("Water shut-off Thursday 10am–1pm", "We are replacing the main valve. Please store some water ahead of time.", 5);
  // A notice to acknowledge (tenant "Notices", swipe to acknowledge): the due
  // date moves with the run, so the row is never overdue on a fresh demo.
  if (!dry && waterNotice !== "DRY") {
    await dx(`/items/hoa_announcements/${waterNotice}`, { method: "PATCH", body: JSON.stringify({ requires_acknowledgment: true, ack_due: day(3) }) });
    // Each run puts the row back: drop acknowledgments of this notice by the demo logins.
    const acks = (await dx(`/items/hoa_acknowledgments${qs({ filter: { announcement: { _eq: waterNotice } }, fields: "id", limit: -1 })}`))?.data ?? [];
    if (acks.length) await dx("/items/hoa_acknowledgments", { method: "DELETE", body: JSON.stringify(acks.map((a: { id: string }) => a.id)) });
  }
  await ann("Holiday lobby decorating", "Volunteers welcome Saturday at 2pm. Cocoa provided.", 2);

  // ── Meetings: one past with minutes, two coming up ──
  const mtg = (title: string, status: string, startDays: number, extra: Record<string, any> = {}) =>
    ensure("hoa_meetings", title, { type: "board", status, meeting_date: at(startDays, 18), end_date: at(startDays, 20), location: "Lobby lounge", is_published: true, target_audience: "all", ...extra });
  await mtg("November board meeting", "completed", -18, { minutes: "Approved the lobby lighting contract. Reviewed reserve study." });
  await mtg("December board meeting", "scheduled", 8, { agenda: "Budget draft\nGutter repair approval\nHoliday party" });
  await mtg("Annual owners meeting", "scheduled", 55, { type: "annual", agenda: "Board elections\nBudget vote" });
  // Each run reopens the RSVPs: drop the demo logins' answers.
  if (!dry) {
    const members = Object.values(ids).map((x) => x.member);
    const rsvps = (await dx(`/items/hoa_meeting_rsvps${qs({ filter: { organization: { _eq: t.orgId }, member: { _in: members } }, fields: "id", limit: -1 })}`).catch(() => null))?.data ?? [];
    if (rsvps.length) await dx("/items/hoa_meeting_rsvps", { method: "DELETE", body: JSON.stringify(rsvps.map((r: { id: string }) => r.id)) });
  }

  // ── A form for owners to sign (owner "Forms to sign"), with its PDF ──
  const formTitle = "Pet registration 2027";
  const form = await findOne("hoa_forms", { organization: { _eq: t.orgId }, title: { _eq: formTitle } }, "id");
  if (form) {
    if (!dry) await dx(`/items/hoa_forms/${form.id}`, { method: "PATCH", body: JSON.stringify({ status: "open", due_date: day(7) }) });
  } else {
    let fileId: string | null = null;
    if (!dry) {
      const fd = new FormData();
      fd.append("title", `${formTitle} (demo)`);
      fd.append("file", new Blob([demoPdf(formTitle, "Register each pet living in your home for 2027 (demo copy).")], { type: "application/pdf" }), "pet-registration-2027.pdf");
      fileId = (await dx("/files", { method: "POST", body: fd }))?.data?.id ?? null;
    }
    await mut(`hoa_forms: ${formTitle}`, "POST", "/items/hoa_forms", {
      ...org, title: formTitle, description: "One form per household, so the building knows who lives here.",
      audience: "owners", status: "open", due_date: day(7), sent_at: at(-2, 9), ...(fileId ? { document: fileId } : {}),
    });
  }

  // ── Polls the owner can vote in ──
  // Options are rows (hoa_poll_options), as every decision the routes make.
  // The JSON `options` column is still required until the step 6 schema
  // change retires it, so it gets the same mirror the create route writes.
  // Dates are relative to the run: an open decision that exists already is put
  // back open, with its closing date ahead again (a demo left for a week would
  // otherwise say "Closes Mon, Nov 30" on an open vote), and its audience reset.
  const poll = async (title: string, closesDays: number, options: string[], audience: "all" | "owners" = "all") => {
    const dates = { status: "open", opened_at: at(-1, 9), closes_at: at(closesDays, 17), closed_at: null, target_audience: audience };
    const id = await ensure("hoa_polls", title, {
      kind: "poll",
      ...dates,
      options: options.map((label, i) => ({ id: `o${i + 1}`, label })),
    });
    if (id === "DRY") return id;
    const row = await findOne("hoa_polls", { id: { _eq: id } }, "id,status,closes_at,target_audience");
    if (row && (row.status !== "open" || Date.parse(row.closes_at ?? "") < now.getTime() + DAY || (row.target_audience ?? "all") !== audience))
      await mut(`hoa_polls: reopen ${title} (closes in ${closesDays} days)`, "PATCH", `/items/hoa_polls/${id}`, dates);
    const have = ((await dx(`/items/hoa_poll_options${qs({ filter: { poll: { _eq: id } }, fields: "key", limit: -1 })}`))?.data ?? []).map((o: { key: string }) => o.key);
    const rows = demoPollOptionRows(id, t.orgId, options, have);
    if (rows.length) await mut(`hoa_poll_options: ${title} (${rows.length})`, "POST", "/items/hoa_poll_options", rows);
    return id;
  };
  const pollIds = [
    await poll("Rooftop deck hours", 10, ["Dawn to 10pm", "Dawn to 9pm", "Dawn to 11pm"]),
    await poll(DEMO_BIKE_ROOM_POLL_TITLE, 9, ["Yes", "No"]),
    // Owners only: the Garage renovation page (./pages.ts) shows it to owners and leaves it out for a tenant.
    await poll(DEMO_OWNERS_POLL_TITLE, 12, ["Yes, from the reserves", "No, by a special assessment"], "owners"),
  ].filter((id) => id !== "DRY");
  // Each run reopens the ballot: drop the demo logins' votes on these polls.
  if (!dry && pollIds.length) {
    const users = Object.values(ids).map((x) => x.user);
    const votes = (await dx(`/items/hoa_poll_votes${qs({ filter: { poll: { _in: pollIds }, user: { _in: users } }, fields: "id", limit: -1 })}`))?.data ?? [];
    if (votes.length) await dx("/items/hoa_poll_votes", { method: "DELETE", body: JSON.stringify(votes.map((v: { id: string }) => v.id)) });
  }

  // ── Team tasks across this week ──
  const task = (title: string, status: string, dueDays: number, done = false) =>
    ensure("hoa_tasks", title, { status, priority: "medium", due_date: day(dueDays), assigned_to: [{ directus_users_id: ids.team.user }], ...(done ? { date_completed: at(dueDays, 10) } : {}) });
  await task("Replace lobby bulbs", "new", 2);
  await task("Post holiday schedule on the notice board", "new", 4);
  await task("Collect bids for hallway paint", "in_progress", 6);
  await task("Update the guest parking sign", "completed", -1, true);
  await task("Photograph the lobby for the website", "completed", -3, true);

  // ── A project past its due date, for the team's Projects queue ──
  const hallway = await ensure("hoa_projects", "Hallway repaint", { status: "active", start_date: day(-40), due_date: day(-5), description: "Repaint the level 2 and 3 hallways." });
  // Its open tasks, so the project page has rows to swipe done (with Undo).
  // Each run reopens them: a visitor's "done" is back to open after the reset.
  const projectTask = async (title: string, status: string, dueDays: number) => {
    if (hallway === "DRY") return;
    const id = await ensure("hoa_tasks", title, { status, priority: "medium", category: "project", project: hallway, due_date: day(dueDays), assigned_to: [{ directus_users_id: ids.team.user }] }, { project: { _eq: hallway } });
    if (dry || id === "DRY") return;
    const row = await findOne("hoa_tasks", { id: { _eq: id } }, "id,status");
    if (row && row.status !== status)
      await mut(`hoa_tasks: reopen ${title}`, "PATCH", `/items/hoa_tasks/${id}`, { status, date_completed: null });
  };
  await projectTask("Patch and sand the level 3 walls", "new", 3);
  await projectTask("Pick the hallway paint color", "in_progress", 5);
  // Its discussion: a question from a resident, answers, and a note staff keep to themselves.
  if (hallway !== "DRY") {
    const comment = async (who: Persona["key"], body: string, hoursAgo: number, extra: { parent_comment?: string | null; is_internal?: boolean } = {}): Promise<string | null> => {
      const at = { target_collection: "hoa_projects", target_id: String(hallway) };
      const have = await findOne("hoa_comments", { target_collection: { _eq: at.target_collection }, target_id: { _eq: at.target_id }, body: { _eq: body } }, "id");
      if (have) return have.id;
      const made = (await mut(`comment from ${who}`, "POST", "/items/hoa_comments", { ...org, ...at, body, status: "published", ...extra }))?.data;
      if (!made?.id || made.id === "DRY") return null;
      await dx(`/items/hoa_comments/${made.id}`, { method: "PATCH", body: JSON.stringify({ user_created: ids[who].user, date_created: new Date(now.getTime() - hoursAgo * 3_600_000).toISOString() }) });
      return made.id;
    };
    const asked = await comment("owner", "<p>Will the level 3 hallway stay open while you paint?</p>", 50);
    if (asked) await comment("team", "<p>Yes. We paint one side at a time, so there is always a way through.</p>", 46, { parent_comment: asked });
    await comment("manager", "<p>Level 2 is running late: the first coat needed a second pass. Level 3 has started.</p>", 28);
    await comment("manager", "<p>The painter agreed to hold the price for the extra coat.</p>", 27, { is_internal: true });
  }

  // ── More of the building's life: projects at each stage, notices, a vote, and a discussion ──
  // So every role's home and every list has rows to read (the purge clears
  // projects, announcements and meetings each night; this puts them back).
  await ensure("hoa_projects", "Lobby refresh", { status: "planning", start_date: day(14), due_date: day(75), description: "New lobby furniture, lighting and a mailroom shelf. Bids due next month." });
  await ensure("hoa_projects", "Roof inspection", { status: "completed", start_date: day(-60), due_date: day(-30), description: "Annual roof inspection. Two small flashing repairs done; report filed in Documents." });
  const elevator = await ensure("hoa_projects", "Elevator modernization", { status: "on_hold", start_date: day(-20), due_date: day(120), description: "Waiting on the board's vote on the controller replacement before ordering parts." });
  if (elevator !== "DRY") {
    await ensure("hoa_tasks", "Get a second elevator quote", { status: "new", priority: "high", category: "project", project: elevator, due_date: day(9), assigned_to: [{ directus_users_id: ids.manager.user }] }, { project: { _eq: elevator } });
  }
  // Each project's steps, one after another, so the timelines and the step chart have a schedule to draw.
  // They go with their project in the purge (the relation cascades).
  for (const title of Object.keys(DEMO_PROJECT_STEPS)) {
    const project = await findOne("hoa_projects", { organization: { _eq: t.orgId }, title: { _eq: title } }, "id,member_visible");
    if (!project) continue;
    // Residents follow these too (a project is admin-only until someone shows it).
    if (!project.member_visible) await mut(`hoa_projects: show ${title} to residents`, "PATCH", `/items/hoa_projects/${project.id}`, { member_visible: true });
    let before: string | null = null;
    for (const step of demoProjectSteps(title, now)) {
      const id = await ensure("hoa_project_events", step.title, { ...step, project: project.id, depends_on: before }, { project: { _eq: project.id } });
      before = id === "DRY" ? null : id;
    }
  }
  await ann("Elevator maintenance Monday", "The north elevator is out 9am–noon Monday for service. The south elevator runs as usual.", 1);
  await ann("Reserve study results are in", "The reserve fund is 68% funded. The full study is in Documents; the board will discuss it at the December meeting.", 8);
  await poll("Holiday party date", 6, ["Friday, Dec 19", "Saturday, Dec 20"]);
  await task("Check the fire extinguisher tags", "new", -2);
  await task("Order salt for the front steps", "new", 1);

  // A community discussion with a reply, written as the demo people (memory:
  // an app-token create is authored by the token's user, so a second write sets it).
  const chatSlug = "building-chat";
  let chat = await findOne("hoa_channels", { organization: { _eq: t.orgId }, slug: { _eq: chatSlug } }, "id,status");
  if (!chat)
    chat = (
      await mut("hoa_channels: #building-chat", "POST", "/items/hoa_channels", {
        ...org, slug: chatSlug, name: "Building chat", description: "Neighbours talking about life in the building.", is_private: false, is_default: true, status: "published",
      })
    )?.data;
  else if (chat.status !== "published" && !dry) await dx(`/items/hoa_channels/${chat.id}`, { method: "PATCH", body: JSON.stringify({ status: "published" }) });
  if (chat?.id && chat.id !== "DRY" && !dry) {
    for (const k of ["tenant", "owner", "board", "team", "manager"] as const)
      if (!(await findOne("hoa_channel_members", { channel: { _eq: chat.id }, user: { _eq: ids[k].user } })))
        await dx("/items/hoa_channel_members", { method: "POST", body: JSON.stringify({ channel: chat.id, user: ids[k].user, hoa_member: ids[k].member, role: "member", invited_by: t.adminUserId }) });
    const say = async (who: Persona["key"], content: string, hoursAgo: number, parent: string | null = null): Promise<string | null> => {
      const have = await findOne("hoa_channel_messages", { channel: { _eq: chat.id }, content: { _eq: content } }, "id");
      if (have) return have.id;
      const made = (await mut(`message from ${who}`, "POST", "/items/hoa_channel_messages", { channel: chat.id, content, parent_message: parent, status: "published" }))?.data;
      if (made?.id) await dx(`/items/hoa_channel_messages/${made.id}`, { method: "PATCH", body: JSON.stringify({ user_created: ids[who].user, date_created: new Date(now.getTime() - hoursAgo * 3_600_000).toISOString() }) }).catch(() => {});
      return made?.id ?? null;
    };
    const bikes = await say("owner", "<p>Does anyone know if the bike room vote covers e-bike charging too?</p>", 30);
    if (bikes) {
      await say("board", "<p>Good question. The plan has two outlets; we can add more if the vote passes.</p>", 26, bikes);
      await say("tenant", "<p>Two would be enough for us on level 4, thanks!</p>", 20, bikes);
    }
    await say("team", "<p>Lobby decorating is Saturday at 2. We still need a ladder and two more hands.</p>", 12);
    await say("tenant", "<p>Found a blue scarf in the mailroom. It is on the shelf by the door.</p>", 3);
  }

  // ── Vendors with end dates across the year ──
  // Vendors are named by `name`, not `title`.
  // The end date is the contract's (`contract_end`); `active_until` is left empty,
  // since these vendors are still on the job. Older runs wrote it there, so it is moved.
  const vendor = async (name: string, category: string, until: string) => {
    const have = await findOne("hoa_vendors", { organization: { _eq: t.orgId }, name: { _eq: name } }, "id,contract_end,active_until");
    if (have) {
      if (!have.contract_end && !dry)
        await dx(`/items/hoa_vendors/${have.id}`, { method: "PATCH", body: JSON.stringify({ contract_end: until, active_until: null }) });
      return;
    }
    await mut(`hoa_vendors: ${name}`, "POST", "/items/hoa_vendors", { ...org, name, category, status: "active", contract_end: until, active_since: "2024-01-01" });
  };
  const year = now.getUTCFullYear();
  await vendor("Harbor Landscaping", "landscaping", `${year}-12-31`);
  await vendor("Summit Elevator Service", "elevator", `${year}-12-15`);
  await vendor("Clearview Window Cleaning", "cleaning", `${year + 1}-03-31`);
  await vendor("Bayside Pest Control", "pest_control", `${year}-11-30`);

  // ── Money approvals waiting on the board (the rule decides who can vote) ──
  const expense = async (title: string, vendorName: string, amount: number, category: string, daysAgo: number) => {
    const id = await ensure("payment_expenses", title, { vendor: vendorName, amount, category, status: "submitted", entered_by: t.adminUserId, expense_date: at(-daysAgo), date_created: at(-daysAgo, 11) });
    if (dry) return;
    const have = await findOne("money_approvals", { organization: { _eq: t.orgId }, expense: { _eq: id } });
    if (!have) {
      const a = (await mut(`approval for ${title}`, "POST", "/items/money_approvals", { ...org, kind: "spend", expense: id, round: 1, state: "pending", mode: "majority", needed: 2, requested_by: t.adminUserId, excluded: [t.adminUserId], date_created: at(-daysAgo, 11) }))?.data;
      await dx(`/items/payment_expenses/${id}`, { method: "PATCH", body: JSON.stringify({ approval: a.id }) });
      return;
    }
    // Each run reopens the vote: drop the decisions visitors made and put the
    // round and its expense back where the seed left them.
    const decisions = (await dx(`/items/money_approval_decisions${qs({ filter: { approval: { _eq: have.id } }, fields: "id", limit: -1 })}`))?.data ?? [];
    if (decisions.length) await dx("/items/money_approval_decisions", { method: "DELETE", body: JSON.stringify(decisions.map((d: { id: string }) => d.id)) });
    await dx(`/items/money_approvals/${have.id}`, { method: "PATCH", body: JSON.stringify({ state: "pending", mode: "majority", needed: 2, decided_at: null, excluded: [t.adminUserId] }) });
    await dx(`/items/payment_expenses/${id}`, { method: "PATCH", body: JSON.stringify({ status: "submitted", approval: have.id }) });
  };
  await expense("Roof gutter repair", "Harbor Roofing", 1800, "maintenance", 3);
  await expense("Elevator controller replacement", "Summit Elevator Service", 4200, "maintenance", 6);
  await expense("Lobby holiday lighting", "Bright Nights Co.", 650, "other", 1);
  // The Ledger entries of votes that are gone, with their search index rows:
  // the ones reopened above, and those of visitors' expenses the purge deleted.
  // The Ledger is append-only, but here it would keep "Bea approved…" for a
  // vote that no longer exists while Expenses reads 0 of 2. Demo org only.
  if (!dry) {
    const logged = (await dx(`/items/org_audit_log${qs({ filter: { organization: { _eq: t.orgId }, event_type: { _in: [...REOPENED_VOTE_EVENTS] } }, fields: "id,event_type,payload", limit: -1 })}`))?.data ?? [];
    const voted = [...new Set(logged.map((r: { payload?: { approval_id?: string } | null }) => r.payload?.approval_id).filter(Boolean))] as string[];
    const decisions = voted.length ? ((await dx(`/items/money_approval_decisions${qs({ filter: { approval: { _in: voted } }, fields: "approval", limit: -1 })}`))?.data ?? []) : [];
    const stale = ledgerRowsWithoutVotes(logged, new Set(decisions.map((d: { approval: string }) => String(d.approval))));
    if (stale.length) {
      const chunks = (await dx(`/items/ai_ledger_chunks${qs({ filter: { entry: { _in: stale } }, fields: "id", limit: -1 })}`))?.data ?? [];
      if (chunks.length) await dx("/items/ai_ledger_chunks", { method: "DELETE", body: JSON.stringify(chunks.map((c: { id: string }) => c.id)) });
      await dx("/items/org_audit_log", { method: "DELETE", body: JSON.stringify(stale) });
    }
  }
  if (overdueCharge && !dry && !(await findOne("money_approvals", { organization: { _eq: t.orgId }, charge: { _eq: overdueCharge }, state: { _eq: "pending" } })))
    await mut("waiver approval on Owen's overdue dues", "POST", "/items/money_approvals", { ...org, kind: "waive", charge: overdueCharge, round: 1, state: "pending", mode: "majority", needed: 2, requested_by: t.adminUserId, excluded: [t.adminUserId], reason: "Owen was travelling when November's dues fell due; asks the board to waive them this once." });

  // ── Published documents, each with a small real PDF ──
  // ── Folders (document categories): find or create by slug; each document is filed in one ──
  const folderIds: Record<string, string> = {};
  for (const name of ["Governing documents", "Financials", "Meetings"]) {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const found = await findOne("hoa_document_categories", { organization: { _eq: t.orgId }, slug: { _eq: slug } });
    if (found) {
      // The folder list only shows published folders, so a folder left unpublished is set right here.
      await mut(`hoa_document_categories: ${name} (published)`, "PATCH", `/items/hoa_document_categories/${found.id}`, { status: "published" });
      folderIds[name] = found.id;
    } else {
      folderIds[name] = (await mut(`hoa_document_categories: ${name}`, "POST", "/items/hoa_document_categories", { ...org, name, slug, status: "published" }))?.data?.id ?? "DRY";
    }
  }

  const publishDoc = async (title: string, body: string, folder: string) => {
    const existing = await findOne("hoa_documents", { organization: { _eq: t.orgId }, title: { _eq: title } });
    if (existing) {
      // Filing is re-applied each run, so a document seeded before folders existed gets one.
      await mut(`hoa_documents: file ${title} in ${folder}`, "PATCH", `/items/hoa_documents/${existing.id}`, { document_category: folderIds[folder] });
      return;
    }
    let fileId: string | null = null;
    if (!dry) {
      const form = new FormData();
      form.append("title", `${title} (demo)`);
      form.append("file", new Blob([demoPdf(title, body)], { type: "application/pdf" }), `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.pdf`);
      fileId = (await dx("/files", { method: "POST", body: form }))?.data?.id ?? null;
    }
    await mut(`hoa_documents: ${title}`, "POST", "/items/hoa_documents", { ...org, title, status: "published", date_published: at(-20), document_category: folderIds[folder], ...(fileId ? { file: fileId } : {}) });
  };
  await publishDoc("Bylaws", "Harborview Lofts bylaws (demo copy).", "Governing documents");
  await publishDoc("2026 Operating Budget", "Approved operating budget for the year (demo copy).", "Financials");
  await publishDoc("November Board Minutes", "Minutes of the November board meeting (demo copy).", "Meetings");

  // ── A draft document for the team's queue ──
  await ensure("hoa_documents", "Parking rules (draft)", { status: "draft" });

  // ── The Ledger: what the demo really did, so a resident's Ledger has a record ──
  // Its published documents and the expenses it paid lately, written by the
  // app's own builders (./ledger). Append-only: only missing entries are added.
  if (!dry) {
    const read = async (path: string) => (await dx(path))?.data ?? [];
    const admin = (await dx(`/users/${t.adminUserId}${qs({ fields: "first_name,last_name,email" })}`))?.data ?? {};
    const orgRow = (await dx(`/items/hoa_organizations/${t.orgId}${qs({ fields: "name" })}`).catch(() => null))?.data;
    const folderName = new Map(Object.entries(folderIds).map(([name, id]) => [id, name]));
    const documents = (await read(`/items/hoa_documents${qs({ filter: { organization: { _eq: t.orgId }, status: { _eq: "published" } }, fields: "id,title,status,date_published,document_category", limit: -1 })}`))
      .map((d: any) => ({ ...d, folder: folderName.get(String(d.document_category ?? "")) ?? null }));
    const expenses = await read(`/items/payment_expenses${qs({ filter: { organization: { _eq: t.orgId }, status: { _eq: "paid" } }, fields: "id,title,vendor,amount,category,status,expense_date,paid_date,paid_reference,paid_without_approval", limit: -1 })}`);
    const logged = await read(`/items/org_audit_log${qs({ filter: { organization: { _eq: t.orgId }, event_type: { _in: ["document_published", "expense_recorded"] } }, fields: "event_type,payload", limit: -1 })}`);
    const entries = demoLedgerEntries({
      organizationId: t.orgId,
      organizationName: orgRow?.name ?? "Harborview Lofts",
      actor: { userId: t.adminUserId, name: [admin.first_name, admin.last_name].filter(Boolean).join(" ") || "Community admin", email: admin.email ?? null },
      now,
      documents,
      expenses,
      existing: new Set(logged.map((r: any) => demoLedgerKey(r.event_type, r.payload?.title))),
    });
    for (const e of entries) await mut(`org_audit_log: ${e.summary}`, "POST", "/items/org_audit_log", e);
  }
}

/**
 * A manager with more than one community: Max Manager also works the second demo
 * community (demo-classic), so the per-community load bars have something to
 * compare. Needs the demo manager user from `seedScenario`; if that has not run
 * yet it says so and skips (the next run picks it up). Idempotent.
 */
export const SECOND_COMMUNITY_REQUESTS: ReadonlyArray<{ title: string; type: string; state: string; daysAgo: number }> = [
  { title: "Courtyard fountain not running", type: "maintenance", state: "open", daysAgo: 11 },
  { title: "Noise complaint, unit 12", type: "violation", state: "reported", daysAgo: 8 },
  { title: "Parking permit renewal question", type: "question", state: "asked", daysAgo: 3 },
  { title: "Fence paint peeling", type: "maintenance", state: "in_progress", daysAgo: 5 },
];

export async function seedManagerSecondCommunity(c: ScenarioCtx, t: { orgId: string; adminUserId: string }): Promise<void> {
  const { dx, findOne, dry, log, now } = c;
  const manager = PERSONAS.find((p) => p.key === "manager")!;
  const email = personaEmail(manager);
  const user = (await dx(`/users${qs({ filter: { email: { _eq: email } }, fields: "id,role", limit: 1 })}`))?.data?.[0];
  if (!user) {
    log(`  Second community for ${email} skipped: the manager user does not exist yet (run the seed again).`);
    return;
  }
  const org = { organization: t.orgId };
  const mut = async (label: string, endpoint: string, body: unknown) => {
    log(`  ${dry ? "(dry) " : ""}${label}`);
    return dry ? { data: { id: "DRY" } } : dx(endpoint, { method: "POST", body: JSON.stringify(body) });
  };
  const member = await findOne("hoa_members", { organization: { _eq: t.orgId }, email: { _eq: email } }, "id");
  if (!member)
    await mut(`member ${email} (second community)`, "/items/hoa_members", {
      ...org, user: user.id, role: user.role, first_name: manager.first, last_name: manager.last, email, member_type: null, status: "active",
      is_manager: true, manager_title: "Property Manager",
      manager_permissions: { inquiries: true, violations: true, directory: true, documents: true, communications: true, feedback: true, projects: true, responsibilities: true },
    });
  const { at } = scenarioDates(now);
  for (const r of SECOND_COMMUNITY_REQUESTS) {
    if (await findOne("hoa_requests", { organization: { _eq: t.orgId }, title: { _eq: r.title } })) continue;
    const created = at(-r.daysAgo, 14);
    const row = (await mut(`hoa_requests: ${r.title}`, "/items/hoa_requests", { ...org, title: r.title, type: r.type, ...requestState(r.type, r.state), priority: "normal", submitted_by: t.adminUserId }))?.data;
    if (!dry && row?.id) await dx(`/items/hoa_requests/${row.id}`, { method: "PATCH", body: JSON.stringify({ date_created: created }) });
  }
}
