/**
 * POST /api/pay/[token]/account — "Create your account" after paying from a
 * link (docs/spec-pay-link.md §3.5, D-114). No session; the link is the
 * credential, opened by `openPayLink` (rows 1 to 6 of §3.4). No body.
 *
 *   - The household has an account: `{ next: 'sign_in', url }`. Nothing sent.
 *   - No account, an email on file: the community's standard owner invitation
 *     (`issueInvitations`) **to the roster's address only**, at most once a day
 *     per household (`paylink-account:<memberId>`, and no second invitation
 *     while one sent in the last day is pending). `{ next: 'check_email' }`
 *     whether or not one was sent this time.
 *   - No email on file, a member no longer active, or no admin to send it
 *     from: `{ next: 'ask_association' }`.
 *
 * The visitor never types the address (S10): a forwarded link must not let
 * someone else take over the household's account. Accepting adopts the
 * roster row by that address, so no second member is made.
 */
import { issueInvitations } from "#core/server/utils/invitations";
import { logPayLink, openPayLink, PAY_LINK_LIMITS, refusePayLink, refusePreview, requireJsonSameOrigin } from "#core/server/utils/pay-links";

const INVITE_TTL_MS = 7 * 86_400_000;
const DAY_MS = 86_400_000;

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export default defineEventHandler(async (event) => {
  requireJsonSameOrigin(event, { route: "account", ip: clientIp(event) });
  refusePreview(event, { route: "account", ip: clientIp(event) });
  const now = new Date();
  const link = await openPayLink(event, getRouterParam(event, "token"), "account", now);
  if (link.org.isDemo) refusePayLink(link.log, { statusCode: 403, reason: "demo" });
  const memberId = link.member.id;

  if (link.member.hasUser) {
    logPayLink(link.log, "account", "sign_in");
    return { next: "sign_in" as const, url: `/auth/login?redirect=/${link.org.slug}/payments%23autopay` };
  }
  // The roster's address: accepting adopts the roster row by it.
  const rowMember = (link.row as { member?: unknown }).member;
  // A former member can still pay what is open (§3.4 row 10), but gets no owner account.
  const status = rowMember && typeof rowMember === "object" ? (rowMember as { status?: unknown }).status : null;
  if (status != null && status !== "active") {
    logPayLink(link.log, "account", "not_active");
    return { next: "ask_association" as const };
  }
  const email = String(rowMember && typeof rowMember === "object" ? ((rowMember as { email?: unknown }).email ?? "") : "")
    .trim()
    .toLowerCase();
  if (!email) {
    logPayLink(link.log, "account", "no_email");
    return { next: "ask_association" as const };
  }
  if (!rateLimit(`paylink-account:${memberId}`, PAY_LINK_LIMITS.account.max, PAY_LINK_LIMITS.account.windowMs)) {
    logPayLink(link.log, "account", "rate_limited");
    return { next: "check_email" as const };
  }

  const config = useRuntimeConfig();
  const adminRole = String(config.public.directusRoleHoaAdmin ?? "");
  const orgId = link.org.id;
  const read = await readItemsBatch({
    member: { collection: "hoa_members", filter: { id: { _eq: memberId } }, fields: ["id", "first_name", "last_name", "member_type", "role"], limit: 1 },
    admins: {
      collection: "hoa_members",
      filter: { _and: [{ organization: { _eq: orgId } }, { role: { _eq: adminRole } }, { status: { _eq: "active" } }, { user: { _nnull: true } }] },
      fields: ["id", "user.id", "user.first_name", "user.last_name", "user.email"],
      sort: ["date_created"],
      limit: 10,
    },
    // An invitation sent in the last day (it expires 7 days after it is made) is still on its way.
    recent: {
      collection: "hoa_invitations",
      filter: {
        _and: [
          { organization: { _eq: orgId } },
          { email: { _eq: email } },
          { invitation_status: { _eq: "pending" } },
          { expires_at: { _gt: new Date(now.getTime() + INVITE_TTL_MS - DAY_MS).toISOString() } },
        ],
      },
      fields: ["id"],
      limit: 1,
    },
  });
  if ((read.recent ?? []).length) {
    logPayLink(link.log, "account", "already_invited");
    return { next: "check_email" as const };
  }
  const member = (read.member ?? [])[0] ?? {};
  // accept-invitation refuses an invitation whose sender has no first name or email.
  const sender = ((read.admins ?? []) as any[]).map((a) => (a.user && typeof a.user === "object" ? a.user : null)).find((u) => u?.id && u.first_name && u.email);
  if (!sender) {
    logPayLink(link.log, "account", "no_sender");
    return { next: "ask_association" as const };
  }

  await issueInvitations(
    {
      organizationId: orgId,
      // The member's own role (a board member stays one), else the owner role.
      roleId: idOf(member.role) ?? String(config.public.directusRoleMember),
      invitedByUserId: String(sender.id),
      inviterName: [sender.first_name, sender.last_name].filter(Boolean).join(" "),
    },
    [
      {
        email,
        firstName: String(member.first_name ?? ""),
        lastName: String(member.last_name ?? ""),
        memberType: member.member_type === "tenant" ? "tenant" : "owner",
        // The roster row already has its units; accepting adopts it.
        unitId: null,
      },
    ],
  );
  logPayLink(link.log, "account", "invited");
  return { next: "check_email" as const };
});
