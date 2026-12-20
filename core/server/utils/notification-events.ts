/**
 * The server half of the notify-event path: hydrate the row, work out who the
 * plan's audience descriptor actually names, and hand the result to
 * `notifyUsers`.
 *
 * The division of labour matters. `core/shared/notifications/events.ts` decides
 * WHAT is news and what it says — pure, testable, no Directus. This decides WHO,
 * which needs the database and therefore can't be pure. Keeping them apart is
 * what makes the copy and the category unit-testable, and it's why the client
 * never gets to influence either: it sends `(collection, action, itemId)`, and
 * every string a member reads is derived from the row we re-read ourselves.
 *
 * Everything here runs on the admin token, so each resolver is written as a
 * scoped read — `organization: { _eq: orgId }` in the filter, not a check after
 * the fact. `notifyUsers` re-scopes the final list anyway (that gate is the
 * program's non-negotiable), but a resolver that reads across communities and
 * relies on a later filter to save it is one refactor away from a leak.
 */

import { withMemberName } from "#core/shared/members/display-name";
import { memberNamePartsFor } from "./member-names";
import { orgTimeZone } from "#core/shared/org-timezone";
import { RESIDENCY_UNIT_FIELDS, standingFor, type MemberResidency } from "#core/shared/members/residency";
import { readItem, readItems, readNotifications, readRevisions } from "@directus/sdk";
import {
  mentionedIds,
  planNotifyEvent,
  type NotifyAudience,
  type NotifyEventPlan,
} from "#core/shared/notifications/events";
import { commentReaders } from "./comment-access";
import { recordCommentInThread } from "./thread-follows";
import { notifyUsers } from "./notify";
import { readMemberTimeZones } from "./member-time-zones";

/** Per-collection field sets. Enough to route and to write the copy, no more. */
const HYDRATE_FIELDS: Record<string, string[]> = {
  hoa_channel_mentions: [
    "id",
    "mentioned_user",
    "mentioned_by.id",
    "mentioned_by.first_name",
    "mentioned_by.last_name",
    "channel.id",
    "channel.name",
    "channel.organization",
    "message.id",
    "message.content",
    "date_created",
  ],
  hoa_meetings: [
    "id",
    "title",
    "type",
    "status",
    "meeting_date",
    "is_published",
    "target_audience",
    "location",
    // The community's zone, for the email's times; and the attachments' names
    // for its list (names only: core/shared/notifications/events.ts).
    "organization.id",
    "organization.timezone",
    "attachments.directus_files_id.filename_download",
    "user_created",
  ],
  hoa_announcements: [
    "id",
    "title",
    "content",
    "status",
    "target_audience",
    "organization",
    "user_created",
  ],
  hoa_comments: [
    "id",
    "status",
    "body",
    "is_internal",
    "is_hidden",
    "option_id",
    "parent_comment",
    "mentioned_users",
    "target_collection",
    "target_id",
    "organization",
    "user_created.id",
    "user_created.first_name",
    "user_created.last_name",
  ],
};

const idOf = (v: any): string | null =>
  !v ? null : typeof v === "string" ? v : v?.id ? String(v.id) : null;

/**
 * The org a row belongs to. Mentions have no `organization` of their own — they
 * hang off a channel — so this is per-collection rather than a field lookup.
 */
function orgIdOf(collection: string, item: Record<string, any>): string | null {
  if (collection === "hoa_channel_mentions") return idOf(item.channel?.organization);
  return idOf(item.organization);
}

export interface NotifyEventResult {
  ok: boolean;
  reason?: string;
  bell?: number;
  push?: number;
  email?: number;
}

/**
 * Announce one event. Returns `{ok:false, reason}` for the many non-failures —
 * a draft comment, an unpublished meeting, a republish that already fired —
 * because "nothing to say" is the normal outcome and shouldn't read as an error
 * to the caller or in the logs.
 *
 * `authorize` is called with the org taken from the ROW, once we've read it, and
 * a false answer stops everything. That ordering is the point: the caller names
 * an item, not a community, so the only org that can be authorized against is
 * the one that actually owns the row. Passing the callback rather than an
 * expected id also keeps this to a single read — the endpoint would otherwise
 * have to fetch the row just to learn which org to check.
 */
export async function announceEvent(input: {
  collection: string;
  action: "create" | "update";
  itemId: string;
  /** Gate on the row's own org. Omit for server-internal callers. */
  authorize?: (orgId: string) => boolean | Promise<boolean>;
  /** The user who triggered it, so they aren't notified about themselves. */
  actorId?: string | null;
  origin?: string | null;
}): Promise<NotifyEventResult> {
  const fields = HYDRATE_FIELDS[input.collection];
  if (!fields) return { ok: false, reason: "collection is not notifiable" };

  const admin = getTypedDirectus();

  let item: Record<string, any> | null;
  try {
    item = (await admin.request(
      readItem(input.collection as never, input.itemId, { fields } as never)
    )) as Record<string, any>;
  } catch (e) {
    console.warn("[notify-event] could not read", input.collection, (e as Error).message);
    return { ok: false, reason: "item not readable" };
  }
  if (!item) return { ok: false, reason: "item not found" };

  const orgId = orgIdOf(input.collection, item);
  if (!orgId) return { ok: false, reason: "item has no organization" };
  if (input.authorize && !(await input.authorize(orgId))) {
    return { ok: false, reason: "not authorized for this organization" };
  }

  // The person who acted, by the community's name for them, not their login's
  // (core/shared/members/display-name.ts). The plan reads first and last name.
  for (const key of ["mentioned_by", "user_created"]) {
    const who = item[key];
    if (who && typeof who === "object" && who.id) {
      item[key] = withMemberName(who, await memberNamePartsFor(orgId, [who.id]));
    }
  }

  const communityZone = item.organization && typeof item.organization === "object" ? orgTimeZone(item.organization) : undefined;
  const now = new Date();
  const planIn = (timeZone: string | undefined, ownZone = false) =>
    planNotifyEvent({ collection: input.collection, action: input.action, item, itemId: input.itemId, timeZone, ownZone, now });
  const plan = planIn(communityZone);
  if (!plan) return { ok: false, reason: "not a notifiable change" };

  if (plan.once && (await alreadyAnnounced(plan))) {
    return { ok: false, reason: "already announced" };
  }

  const send = (p: NotifyEventPlan, to: string[]) =>
    notifyUsers({
      organizationId: orgId,
      recipientUserIds: to,
      category: p.category,
      subject: p.subject,
      message: p.message,
      collection: p.collection,
      item: p.item,
      path: p.path,
      origin: input.origin ?? null,
      excludeUserId: input.actorId || p.actorId || null,
      // A published meeting's email twin, gated on each member's meeting email
      // preference by notifyUsers.
      email: p.email ? { ...p.email, emailType: "notice", badgeLabel: "Meeting" } : null,
    });

  const counts = { bell: 0, push: 0, email: 0 };
  const add = (c: { bell: number; push: number; email: number }) => {
    counts.bell += c.bell;
    counts.push += c.push;
    counts.email += c.email;
  };

  if (input.collection === "hoa_comments") {
    const { mentioned, others, involved } = await commentRecipients(orgId, plan, item);
    // The thread's inbox rows (docs/plan-inbox-and-presence.md §2.2). Bookkeeping
    // must never cost anyone their notification.
    if (input.action === "create" && involved.length) {
      try {
        await recordCommentInThread({ orgId, comment: item, involved, mentioned });
      } catch (e) {
        console.warn("[notify-event] could not record the thread", (e as Error).message);
      }
    }
    if (mentioned.length) add(await send({ ...plan, ...plan.mention }, mentioned));
    if (others.length) add(await send(plan, others));
    return { ok: true, ...counts };
  }

  const recipients = await resolveAudience(orgId, plan.audience, item);
  if (!recipients.length) return { ok: true, ...counts };

  // A meeting's time reads on each person's own clock when they chose one
  // (Account › Language and time zone): one send per zone, the rest as planned.
  const zones =
    plan.email && communityZone && input.collection === "hoa_meetings"
      ? await readMemberTimeZones(getTypedDirectus(), recipients, communityZone)
      : {};
  const byZone = new Map<string, string[]>();
  const onCommunity: string[] = [];
  for (const u of recipients) {
    const z = zones[u];
    if (z) byZone.set(z, [...(byZone.get(z) ?? []), u]);
    else onCommunity.push(u);
  }
  if (onCommunity.length) add(await send(plan, onCommunity));
  for (const [zone, to] of byZone) add(await send(planIn(zone, true) ?? plan, to));

  return { ok: true, ...counts };
}

/**
 * Has this (collection, item) already produced a bell row?
 *
 * The cheapest honest idempotency available: `directus_notifications` has no
 * place to stamp an event key, but it does carry collection + item, and for the
 * `once` events (a state transition, not a message) one row is one announcement.
 * A republish therefore stays quiet, and so does a double-fire from a client
 * that retried. Read failure returns false — a duplicate notification is a much
 * smaller harm than a silently lost one.
 */
async function alreadyAnnounced(plan: NotifyEventPlan): Promise<boolean> {
  try {
    const rows = (await getTypedDirectus().request(
      readNotifications({
        filter: { collection: { _eq: plan.collection }, item: { _eq: plan.item } },
        fields: ["id"],
        limit: 1,
      })
    )) as Array<{ id: number }>;
    return (rows?.length ?? 0) > 0;
  } catch (e) {
    console.warn("[notify-event] dedupe check failed; announcing anyway", (e as Error).message);
    return false;
  }
}

/**
 * Who hears about a comment, split by what they read: `mentioned` are told they
 * were mentioned, `others` that someone commented. Nobody is in both, and
 * nobody is told twice about one comment, however often it is edited or
 * announced: a bell row naming it is the record of who was told.
 *
 *   posted   everyone it mentions who may read it, and the conversation
 *   edited   only people this edit newly mentions
 *
 * Someone mentioned who may not read the comment hears nothing at all, not even
 * as a past commenter.
 */
async function commentRecipients(
  orgId: string,
  plan: NotifyEventPlan,
  item: Record<string, any>
): Promise<{ mentioned: string[]; others: string[]; involved: string[] }> {
  const nobody = { mentioned: [], others: [], involved: [] };
  const edited = plan.audience.kind === "mentioned";
  const named = plan.mention?.userIds ?? [];

  let fresh = named;
  if (edited) {
    const before = await mentionedBeforeEdit(plan.item);
    fresh = before ? named.filter((id) => !before.has(id)) : [];
    if (!fresh.length) return nobody;
  }

  const told = await toldAbout(plan);
  // Unreadable: a new comment is announced anyway, as alreadyAnnounced does. An
  // edit is not, since its people may well have been told when it was posted.
  if (!told && edited) return nobody;
  const untold = (ids: string[]) => ids.filter((id) => id !== plan.actorId && !told?.has(id));

  const mentioned = await commentReaders(orgId, item, untold(fresh));
  const others = edited ? [] : await resolveAudience(orgId, plan.audience, item);
  // Everyone in the conversation, told or not: the thread's follow rows are
  // theirs (the author included). Only a new comment has them.
  const involved = edited ? [] : [...new Set([...(plan.actorId ? [plan.actorId] : []), ...named, ...others])];
  return { mentioned, others: untold(others).filter((id) => !named.includes(id)), involved };
}

/** Who already has a bell row about this item, read or not. Null when unreadable. */
async function toldAbout(plan: NotifyEventPlan): Promise<Set<string> | null> {
  try {
    const rows = (await getTypedDirectus().request(
      readNotifications({
        filter: { collection: { _eq: plan.collection }, item: { _eq: plan.item } },
        fields: ["recipient"],
        limit: -1,
      })
    )) as Array<{ recipient?: unknown }>;
    return new Set((rows ?? []).map((r) => idOf(r.recipient)).filter(Boolean) as string[]);
  } catch (e) {
    console.warn("[notify-event] could not read who was told", (e as Error).message);
    return null;
  }
}

/**
 * Everyone the comment had mentioned at any point before its latest text edit,
 * from Directus's revisions, which keep the whole row after every write. The
 * bell rows cannot answer this alone: someone who muted comments has none, nor
 * does anyone mentioned before mentions were announced, and fixing a typo must
 * not tell them. Null (say nothing) when there is no edit, or nothing kept
 * from before it.
 */
async function mentionedBeforeEdit(commentId: string): Promise<Set<string> | null> {
  try {
    const rows = (await getTypedDirectus().request(
      readRevisions({
        filter: { collection: { _eq: "hoa_comments" }, item: { _eq: commentId } },
        fields: ["id", "data", "delta"],
        sort: ["id"],
        limit: -1,
      } as never)
    )) as Array<{ data?: Record<string, unknown> | null; delta?: Record<string, unknown> | null }>;
    // Hiding or reporting a comment writes a revision too; only an edit's changes the body.
    const edit = (rows ?? []).findLastIndex((r) => !!r.delta && "body" in r.delta);
    if (edit < 1) return null;
    return new Set(rows.slice(0, edit).flatMap((r) => mentionedIds(r.data?.mentioned_users)));
  } catch (e) {
    console.warn("[notify-event] could not read the comment's earlier mentions", (e as Error).message);
    return null;
  }
}

/** Turn an audience descriptor into user ids, org-scoped at the read. */
async function resolveAudience(
  orgId: string,
  audience: NotifyAudience,
  item: Record<string, any>
): Promise<string[]> {
  switch (audience.kind) {
    case "user":
      return [audience.id];

    case "admins":
      return adminUserIds(orgId);

    case "org-audience":
      return orgAudienceUserIds(orgId, audience.audience);

    case "participants":
      return participantUserIds(orgId, audience, item);

    case "mentioned":
      return []; // commentRecipients answers it, from the plan's `mention`
  }
}

/** Admins and property managers — the people a community expects to be told. */
export async function adminUserIds(orgId: string): Promise<string[]> {
  const config = useRuntimeConfig();
  const roles = [
    config.public.directusRoleHoaAdmin,
    config.public.directusRolePropertyManager,
  ].filter(Boolean) as string[];
  if (!roles.length) return [];

  const rows = (await getTypedDirectus().request(
    readItems("hoa_members", {
      filter: {
        organization: { _eq: orgId },
        status: { _eq: "active" },
        role: { _in: roles },
      },
      fields: ["user"],
      limit: -1,
    })
  )) as Array<{ user: unknown }>;
  return [...new Set((rows || []).map((r) => idOf(r.user)).filter(Boolean) as string[])];
}

/**
 * Everyone an announcement or meeting is addressed to.
 *
 * The audience vocabulary comes from the content collections
 * (`all | owners | tenants | board_members`) and has to be translated to the
 * membership model, where "owners"/"tenants" is the residency `standingFor()`
 * resolves (the current unit link first, `hoa_members.member_type` as the
 * fallback) and board
 * membership lives in a separate terms collection. `all` is the common case and
 * is deliberately the fallback for an unrecognised tag: a meeting notice reaching
 * more members than intended is a smaller failure than one reaching nobody.
 */
export async function orgAudienceUserIds(orgId: string, audience: string): Promise<string[]> {
  const admin = getTypedDirectus();
  const tag = String(audience || "all").replace(/\s+/g, "_").toLowerCase();

  if (tag === "board_members") {
    const now = new Date().toISOString();
    const terms = (await admin.request(
      readItems("hoa_board_members", {
        filter: {
          hoa_member: { organization: { _eq: orgId }, status: { _eq: "active" } },
        },
        fields: ["term_end", { hoa_member: ["user"] }],
        limit: -1,
      })
    )) as Array<{ term_end?: string | null; hoa_member?: { user?: unknown } }>;
    return [
      ...new Set(
        (terms || [])
          .filter((t) => !t.term_end || t.term_end >= now)
          .map((t) => idOf(t.hoa_member?.user))
          .filter(Boolean) as string[]
      ),
    ];
  }

  // Owners/tenants are resolved here, not filtered in Directus: a member whose
  // unit link says tenant can still carry `member_type: "owner"` from before
  // residency moved onto the link, and a Directus filter on the member field
  // would mail them as an owner.
  const byResidency = tag === "owners" || tag === "tenants";
  const rows = (await admin.request(
    readItems("hoa_members", {
      filter: { organization: { _eq: orgId }, status: { _eq: "active" } } as never,
      fields: (byResidency ? ["user", "member_type", ...RESIDENCY_UNIT_FIELDS] : ["user"]) as never,
      limit: -1,
    })
  )) as Array<MemberResidency & { user: unknown }>;
  const want = tag === "owners" ? "owner" : "tenant";
  const audienceRows = byResidency ? (rows || []).filter((r) => standingFor(r) === want) : rows || [];
  return [...new Set(audienceRows.map((r) => idOf(r.user)).filter(Boolean) as string[])];
}

export interface MemberWithoutAccount {
  /** The `hoa_members` id. */
  id: string;
  email: string;
  first_name: string | null;
  unsubscribe_token: string | null;
}

/**
 * The same audience's members who have no account and do have an email address: they can be emailed and
 * nothing else. Left out: a bounced address, and anyone who unsubscribed (with no account, that is the only
 * way they have to say no). One per address. A board-only audience has none: the board works in the app.
 */
export async function orgAudienceWithoutAccounts(orgId: string, audience: string): Promise<MemberWithoutAccount[]> {
  const tag = String(audience || "all").replace(/\s+/g, "_").toLowerCase();
  if (tag === "board_members") return [];
  const rows = (await getTypedDirectus().request(
    readItems("hoa_members", {
      filter: { organization: { _eq: orgId }, status: { _eq: "active" }, user: { _null: true }, email: { _nnull: true } } as never,
      fields: ["id", "email", "first_name", "email_bounced", "email_community_opt_out", "unsubscribe_token", "member_type", ...RESIDENCY_UNIT_FIELDS] as never,
      limit: -1,
    })
  )) as unknown as Array<MemberResidency & MemberWithoutAccount & { email_bounced?: boolean | null; email_community_opt_out?: boolean | null }>;
  const want = tag === "owners" ? "owner" : tag === "tenants" ? "tenant" : null;
  const byAddress = new Map<string, MemberWithoutAccount>();
  for (const r of rows || []) {
    const address = r.email?.trim().toLowerCase();
    if (!address?.includes("@") || r.email_bounced === true || r.email_community_opt_out === true) continue;
    if ((want && standingFor(r) !== want) || byAddress.has(address)) continue;
    byAddress.set(address, { id: String(r.id), email: r.email.trim(), first_name: r.first_name ?? null, unsubscribe_token: r.unsubscribe_token ?? null });
  }
  return [...byAddress.values()];
}

/**
 * The people already in a conversation: everyone who has commented on the same
 * target, plus whoever the target itself points at (a request's submitter and
 * assignee). An internal note goes to staff only, and of them only to those who
 * may read it: a manager without the area's grant cannot open the note, so must
 * not receive its text here. A decision's commenters are likewise cut to who
 * may read the comment (a waiting question, a draft no longer shared). If that
 * cannot be read, nobody is told: a missed bell is a smaller harm than a leaked note.
 */
async function participantUserIds(
  orgId: string,
  audience: Extract<NotifyAudience, { kind: "participants" }>,
  item: Record<string, any>
): Promise<string[]> {
  const admin = getTypedDirectus();

  if (item.is_internal) return commentReaders(orgId, item, await adminUserIds(orgId));

  const ids = new Set<string>();

  const siblings = (await admin.request(
    readItems("hoa_comments", {
      filter: {
        organization: { _eq: orgId },
        target_collection: { _eq: audience.collection },
        target_id: { _eq: audience.id },
        status: { _eq: "published" },
        is_internal: { _neq: true },
      },
      fields: ["user_created"],
      limit: 200,
    })
  )) as Array<{ user_created: unknown }>;
  for (const c of siblings || []) {
    const uid = idOf(c.user_created);
    if (uid) ids.add(uid);
  }

  // A request's own people, so the first comment on a request still reaches
  // someone rather than only the person who wrote it.
  if (audience.collection === "hoa_requests") {
    try {
      const target = (await admin.request(
        readItem("hoa_requests", audience.id, {
          fields: ["id", "organization", "submitted_by", "assigned_to"],
        } as never)
      )) as Record<string, any>;
      if (idOf(target?.organization) === orgId) {
        for (const uid of [idOf(target.submitted_by), idOf(target.assigned_to)]) {
          if (uid) ids.add(uid);
        }
      }
    } catch {
      // The comment still reaches the other commenters.
    }
  }

  // A decision's commenters are not all its readers: a question still waiting
  // is its asker's and whoever runs decisions', and a draft taken back is
  // nobody's but theirs again. Only those who may read it hear of it.
  if (audience.collection === "hoa_polls") return commentReaders(orgId, item, [...ids]);

  return [...ids];
}
