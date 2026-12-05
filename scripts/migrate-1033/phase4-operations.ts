/**
 * 1033 Lenox migration, phase 4: operations
 * (docs/plan-1033-legacy-migration.md › Phases › 4).
 *
 * Create-or-fill only (scripts/lib/migrate-1033.ts): nothing already in HOA
 * Connect is overwritten or deleted. Finance, channels, tasks and notices are
 * left out.
 *
 *   vendors   only those not flagged auto_created / created_from_import
 *             (decision 1); matched on org + company. The rest are listed.
 *   projects  matched on org + title; events on project + title + date; event
 *             files on event + file (copied into the org's Documents folder).
 *   requests  matched on metadata.legacy_id.
 *   comments  on requests only; matched on request + body.
 *
 * A request or comment this run creates then gets a second write with its legacy
 * date_created and, for a comment, its author (the legacy user matched by email).
 * App-token creates would otherwise be stamped "today, by the token's user".
 *
 * Run: pnpm exec dotenv -- tsx scripts/migrate-1033/phase4-operations.ts [--dry]
 */
import {
  DRY,
  SOURCE_URL,
  TARGET_URL,
  appendLog,
  clean,
  copyFile,
  createOrFill,
  getOrg,
  loadMemberMap,
  loadUnitMap,
  orgFolder,
  printTallies,
  readSource,
  readTarget,
  src,
  tally,
  tallyLines,
  tgt,
  type TargetOrg,
} from "../lib/migrate-1033";

const key = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const notes: string[] = [];
const rows: string[] = [];

/** Backdate (and attribute) a row this run just created. */
async function stamp(collection: string, id: string, patch: Record<string, unknown>) {
  if (!DRY) await tgt(`/items/${collection}/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
}
/** Legacy timestamps carry a Z; keep them as they are. */
const when = (v: unknown) => (v ? String(v) : undefined);

/** An event's description is shown and edited as plain text, so legacy HTML is flattened. */
function plainText(html: string | null): string | null {
  const text = (html ?? "")
    .replace(/<li[^>]*>\s*/gi, "- ")
    .replace(/<br\s*\/?>|<\/(p|li|div|blockquote|ul|ol)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&ldquo;|&rdquo;|&quot;/g, '"')
    .replace(/&rsquo;|&lsquo;|&#39;/g, "'")
    .replace(/&mdash;/g, "—")
    .replace(/&ndash;/g, "–")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\n\n(?=- )/g, "\n")
    .trim();
  return text || null;
}

// ── Vendors ─────────────────────────────────────────────────────────────────
/** legacy category (lower case) → hoa_vendors.category; anything else is "other" + category_other. */
const VENDOR_CATEGORY: Record<string, string> = { construction: "general_contractor" };

async function migrateVendors(org: TargetOrg, memberMap: Map<number, string>) {
  const all = await readSource("vendors");
  const links = await readSource("vendors_people");
  const keep = all.filter((v) => !v.auto_created && !v.created_from_import);
  const skipped = all.filter((v) => v.auto_created || v.created_from_import).map((v) => String(v.title));
  tally("vendors", "skipped", skipped.length);

  const existing = await readTarget("hoa_vendors", { organization: { _eq: org.id } });
  const map = new Map<number, string>();
  for (const v of keep) {
    const company = clean(v.title);
    const region = [clean(v.state), clean(v.zip)].filter(Boolean).join(" ");
    const address =
      [clean(v.address_line_1), clean(v.address_line_2), clean(v.city), region].filter(Boolean).join(", ") || clean(v.address);
    const legacyCategory = clean(v.category);
    const category = VENDOR_CATEGORY[key(legacyCategory)] ?? "other";
    const people = links.filter((l) => l.vendors_id === v.id && l.people_id);
    const member = people.map((l) => memberMap.get(l.people_id)).find(Boolean) ?? null;
    if (people.length && !member) notes.push(`vendor ${company}: legacy contact (people ${people.map((l) => `#${l.people_id}`).join(", ")}) is not a member; hoa_member left empty`);

    const res = await createOrFill(
      "hoa_vendors",
      {
        organization: org.id,
        company,
        email: clean(v.email),
        phone: clean(v.phone),
        website: clean(v.website),
        address,
        category,
        category_other: category === "other" ? legacyCategory : null,
        status: v.status === "archived" ? "archived" : "active",
        show_to_members: true, // the app's own default (schema and the Add vendor form)
        hoa_member: member,
      },
      "vendors",
      { existing: existing.find((e) => key(e.company) === key(company)) ?? null, createOnly: ["status", "show_to_members", "category", "category_other"] }
    );
    map.set(v.id, res.id);
    rows.push(`vendor ${res.outcome}: ${company} (${legacyCategory} → ${category}${category === "other" ? ` / ${legacyCategory}` : ""})`);
  }
  return { map, kept: keep.map((v) => String(v.title)), skipped };
}

// ── Projects, events, files ─────────────────────────────────────────────────
const PROJECT_STATUS = ["planning", "active", "on_hold", "completed", "archived"];

async function migrateProjects(org: TargetOrg, vendorMap: Map<number, string>) {
  const projects = await readSource("projects");
  const events = await readSource("project_events");
  const files = await readSource("project_event_files");
  const have = await readTarget("hoa_projects", { organization: { _eq: org.id } });
  const haveEvents = await readTarget("hoa_project_events", { organization: { _eq: org.id } });
  const haveFiles = await readTarget("hoa_project_events_files", { hoa_project_events_id: { organization: { _eq: org.id } } });
  const folder = files.length ? await orgFolder(org, "Documents") : "";

  for (const p of projects) {
    const title = clean(p.name);
    const project = await createOrFill(
      "hoa_projects",
      {
        organization: org.id,
        title,
        description: clean(p.description),
        status: PROJECT_STATUS.includes(p.status) ? p.status : "planning",
        start_date: p.start_date,
        due_date: p.target_end_date,
        completion_date: p.actual_end_date,
        color: clean(p.color),
        icon: clean(p.icon)?.replace(/^i-lucide-/, "lucide:") ?? null,
        member_visible: !!p.member_visible,
      },
      "projects",
      { existing: have.find((e) => key(e.title) === key(title)) ?? null, createOnly: ["status", "member_visible"] }
    );
    rows.push(`project ${project.outcome}: ${title}`);

    for (const e of events.filter((x) => x.project_id === p.id).sort((a, b) => String(a.event_date).localeCompare(String(b.event_date)))) {
      const date = e.event_date ? String(e.event_date).slice(0, 10) : null;
      const event = await createOrFill(
        "hoa_project_events",
        {
          organization: org.id,
          project: project.id,
          title: clean(e.title),
          description: plainText(e.description),
          event_date: date,
          is_milestone: !!e.is_milestone,
          type: e.is_milestone ? "milestone" : "other",
          // Legacy status is only published/draft; a published past event happened.
          status: e.status === "published" ? (date && date <= new Date().toISOString().slice(0, 10) ? "completed" : "scheduled") : "draft",
        },
        "project events",
        {
          existing: haveEvents.find((h) => h.project === project.id && key(h.title) === key(e.title) && h.event_date === date) ?? null,
          createOnly: ["status", "type", "is_milestone"],
        }
      );
      rows.push(`  event ${event.outcome}: ${date} ${clean(e.title)}`);

      for (const f of files.filter((x) => x.project_event_id === e.id && x.directus_files_id)) {
        const fileId = await copyFile(f.directus_files_id, folder, "files");
        if (!fileId) continue;
        const link = await createOrFill(
          "hoa_project_events_files",
          { hoa_project_events_id: event.id, directus_files_id: fileId },
          "event files",
          { existing: haveFiles.find((h) => h.hoa_project_events_id === event.id && h.directus_files_id === fileId) ?? null }
        );
        rows.push(`    file link ${link.outcome}: ${fileId}`);
      }
    }
  }

  // The legacy vendors_projects junction has no project column on every instance.
  const joins = await readSource("vendors_projects");
  const haveJoins = await readTarget("hoa_projects_vendors", { hoa_projects_id: { organization: { _eq: org.id } } });
  for (const j of joins) {
    const vendor = vendorMap.get(j.vendors_id);
    if (!j.projects_id || !vendor) {
      tally("project vendors", "skipped");
      notes.push(`vendors_projects #${j.id}: ${!j.projects_id ? "names no project at source" : "its vendor did not come across"}; not written`);
      continue;
    }
    const legacy = projects.find((p) => p.id === j.projects_id);
    const target = (await readTarget("hoa_projects", { organization: { _eq: org.id } }, "id,title")).find((t) => key(t.title) === key(legacy?.name));
    if (!target) {
      tally("project vendors", "skipped");
      continue;
    }
    await createOrFill(
      "hoa_projects_vendors",
      { hoa_projects_id: target.id, hoa_vendors_id: vendor },
      "project vendors",
      { existing: haveJoins.find((h) => h.hoa_projects_id === target.id && h.hoa_vendors_id === vendor) ?? null }
    );
  }
}

// ── Requests ────────────────────────────────────────────────────────────────
const REQUEST_STATUS: Record<string, string> = {
  new: "open",
  open: "open",
  "in progress": "in_progress",
  waiting: "waiting",
  resolved: "resolved",
  closed: "closed",
};
/** legacy category → type, category. "inquiry" is the app's website-lead shape (public-inquiry.post.ts). */
const REQUEST_KIND: Record<string, { type: string; category: string }> = {
  maintenance: { type: "maintenance", category: "maintenance" },
  question: { type: "question", category: "question" },
  inquiry: { type: "task", category: "landing_inquiry" },
  volunteer: { type: "task", category: "volunteer" },
};
const PRIORITY: Record<string, string> = { low: "low", medium: "normal", normal: "normal", high: "high", urgent: "urgent" };

async function migrateRequests(org: TargetOrg, unitMap: Map<number, string>) {
  const legacy = await readSource("requests");
  const members = await readTarget("hoa_members", { organization: { _eq: org.id } }, "id,email");
  const have = await readTarget("hoa_requests", { organization: { _eq: org.id } });
  const map = new Map<string, string>();

  for (const r of [...legacy].sort((a, b) => String(a.date_created).localeCompare(String(b.date_created)))) {
    const kind = REQUEST_KIND[key(r.category)];
    const status = REQUEST_STATUS[key(r.status)];
    if (!kind || !status) throw new Error(`request ${r.id}: no mapping for category "${r.category}" / status "${r.status}"`);
    const email = clean(r.email)?.toLowerCase() ?? null;
    const matches = email ? members.filter((m) => key(m.email) === email) : [];
    // The app reads workflow_state for the shown state; question's states have their own names.
    const workflowState =
      kind.type === "question" ? (status === "resolved" ? "answered" : status === "closed" ? "closed" : "asked") : status;
    const metadata: Record<string, unknown> = {
      legacy_id: r.id,
      legacy_category: r.category,
      workflow_state: workflowState,
      submitter_name: clean(r.name),
      submitter_email: clean(r.email),
      submitter_phone: clean(r.phone),
      contact_preference: clean(r.contact_preference),
      allow_access: r.allow_access ?? null,
      contact_info: clean(r.contact_info),
    };
    if (kind.category === "landing_inquiry") {
      Object.assign(metadata, {
        source: "public_landing",
        inquiry_category: "general",
        visitor_name: clean(r.name),
        visitor_email: clean(r.email),
        visitor_phone: clean(r.phone),
      });
    }
    const existing = have.find((h) => h.metadata?.legacy_id === r.id) ?? null;
    const res = await createOrFill(
      "hoa_requests",
      {
        organization: org.id,
        title: clean(r.subject) ?? "Request",
        description: clean(r.description),
        type: kind.type,
        category: kind.category,
        status,
        priority: PRIORITY[key(r.priority)] ?? "normal",
        unit: r.unit ? (unitMap.get(r.unit) ?? null) : null,
        member: matches.length === 1 ? matches[0].id : null,
        metadata,
      },
      "requests",
      { existing, createOnly: ["status", "type", "category", "priority", "metadata"] }
    );
    if (res.outcome === "created") await stamp("hoa_requests", res.id, { date_created: when(r.date_created) });
    map.set(r.id, res.id);
    rows.push(
      `request ${res.outcome}: ${clean(r.subject)} — ${r.category} → ${kind.type}/${kind.category}, ${r.status} → ${status}, unit ${r.unit ? (unitMap.has(r.unit) ? "mapped" : "UNMAPPED") : "none"}, member ${matches.length === 1 ? "matched" : "none"}`
    );
  }
  return map;
}

// ── Comments ────────────────────────────────────────────────────────────────
async function migrateComments(org: TargetOrg, requestMap: Map<string, string>) {
  const legacy = (await readSource("comments", "*", { target_collection: { _eq: "requests" } })).sort((a, b) =>
    String(a.date_created).localeCompare(String(b.date_created))
  );
  const have = await readTarget("hoa_comments", { organization: { _eq: org.id }, target_collection: { _eq: "hoa_requests" } });

  const authors = new Map<string, string | null>();
  async function author(legacyUser: string | null): Promise<string | null> {
    if (!legacyUser) return null;
    if (!authors.has(legacyUser)) {
      const email = clean((await src(`/users/${legacyUser}?fields=email`))?.data?.email);
      const found = email
        ? (await tgt(`/users?filter=${encodeURIComponent(JSON.stringify({ email: { _icontains: email } }))}&fields=id,email`))?.data ?? []
        : [];
      authors.set(legacyUser, found.find((u: any) => key(u.email) === key(email))?.id ?? null);
    }
    return authors.get(legacyUser)!;
  }

  const map = new Map<string, string>();
  const claimed = new Set<string>();
  let attributed = 0;
  // Parents first: a reply is always newer than what it answers.
  for (const c of legacy) {
    const target = requestMap.get(c.target_id);
    if (!target) {
      tally("comments", "skipped");
      notes.push(`comment ${c.id}: its request did not come across`);
      continue;
    }
    const body = clean(c.content);
    const parent = c.parent_id ? (map.get(c.parent_id) ?? null) : null;
    if (c.parent_id && !parent) notes.push(`comment ${c.id}: parent ${c.parent_id} not found; posted at top level`);
    const existing = have.find((h) => !claimed.has(h.id) && h.target_id === target && h.body === body) ?? null;
    const res = await createOrFill(
      "hoa_comments",
      {
        organization: org.id,
        target_collection: "hoa_requests",
        target_id: target,
        parent_comment: parent,
        body,
        status: "published",
        is_edited: !!c.is_edited,
      },
      "comments",
      { existing, createOnly: ["status", "is_edited"] }
    );
    claimed.add(res.id);
    map.set(c.id, res.id);
    if (res.outcome === "created") {
      const by = await author(c.user_created);
      if (by) attributed++;
      await stamp("hoa_comments", res.id, { date_created: when(c.date_created), ...(by ? { user_created: by } : {}) });
    }
  }
  rows.push(`comments: ${legacy.length} at source, ${attributed} new one(s) attributed to a matched user`);
}

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\n🏢 1033 Lenox phase 4 (operations)${DRY ? "  (DRY RUN — no writes)" : ""}`);
  console.log(`   source: ${SOURCE_URL}\n   target: ${TARGET_URL}`);
  const org = await getOrg();
  console.log(`   org:    ${org.slug} (${org.id})`);

  const unitMap = await loadUnitMap(org.id);
  const memberMap = await loadMemberMap(org.id);
  const vendors = await migrateVendors(org, memberMap);
  await migrateProjects(org, vendors.map);
  const requestMap = await migrateRequests(org, unitMap);
  await migrateComments(org, requestMap);

  printTallies();
  const sections: [string, string[]][] = [
    ["Rows", rows],
    [`Vendors brought across (${vendors.kept.length})`, vendors.kept],
    [`Vendors skipped for the finance pass (${vendors.skipped.length})`, vendors.skipped],
    ["Notes", notes],
  ];
  for (const [title, lines] of sections) console.log(`\n   ${title}\n${lines.map((l) => `   - ${l}`).join("\n")}`);

  if (!DRY) {
    const file = appendLog(
      "phase4",
      [
        `\n## Phase 4 run, ${new Date().toISOString()}`,
        "",
        "```",
        ...tallyLines(),
        "```",
        ...sections.flatMap(([title, lines]) => ["", `### ${title}`, "", ...(lines.length ? lines.map((l) => `- ${l}`) : ["- none"])]),
        "",
      ].join("\n")
    );
    console.log(`\n   log appended to ${file}`);
  }
  console.log(DRY ? "\n🔍 Dry run — nothing was written." : "\n✅ Phase 4 written.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e?.message ?? e);
  process.exit(1);
});
