/**
 * Issue an invitation to a community: the row `accept-invitation` reads, and
 * the branded email with its link. Moved out of `invite-member.post.ts` so an
 * approved lease can invite its tenant the same way the Members page does.
 *
 * Callers decide whether this person may be invited (inviteGateFor, no
 * pending invitation) and who may send it; this only issues it.
 *
 * `issueInvitations` is the same thing for many people at once (bulk import,
 * docs/plan-operate-first-ux.md Session 4): one organization read, one role
 * read, ONE create for every row, then the emails. Directus serializes writes,
 * so a loop of single creates would cost a round trip per person.
 */
import { createItem, createItems, readItem } from "@directus/sdk";
import { randomBytes } from "crypto";
import type { ManagerGrants } from "#core/shared/transition/grants";
import type { Residency } from "#core/shared/members/residency";
import { sendHoaInvitationEmail } from "./invitation-email";

export interface IssueInvitationInput {
  organizationId: string;
  /** Lower-cased and trimmed by the caller. */
  email: string;
  firstName: string;
  lastName: string;
  roleId: string;
  invitedByUserId: string;
  inviterName: string;
  memberType: Residency | null;
  unitId: string | null;
  managerPermissions?: ManagerGrants | null;
}

export type IssueInvitationPerson = Pick<IssueInvitationInput, "email" | "firstName" | "lastName" | "memberType" | "unitId">;
export type IssueInvitationCommon = Omit<IssueInvitationInput, keyof IssueInvitationPerson>;
export interface IssuedInvitation {
  id: string;
  email: string | null;
  expires_at: string;
}

export async function issueInvitation(input: IssueInvitationInput): Promise<IssuedInvitation> {
  const { email, firstName, lastName, memberType, unitId, ...common } = input;
  const [issued] = await issueInvitations(common, [{ email, firstName, lastName, memberType, unitId }]);
  return issued!;
}

/**
 * One invitation per person, in the order given. Emails must be distinct
 * (lower-cased and trimmed by the caller); the rows are matched back by email.
 */
export async function issueInvitations(
  common: IssueInvitationCommon,
  people: readonly IssueInvitationPerson[]
): Promise<IssuedInvitation[]> {
  if (people.length === 0) return [];
  const { organizationId, roleId } = common;
  const config = useRuntimeConfig();
  const directus = getTypedDirectus();

  // Set expiration (7 days from now)
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);

  // Get organization details for email (including branding info)
  const organization = await directus.request(
    readItem("hoa_organizations", organizationId, {
      fields: ["name", "legal_name", "slug", "email", "phone", "street_address", "city", "state", "zip", { settings: ["logo"] }],
    })
  );

  // Build organization logo URL if available
  let orgLogoUrl: string | undefined;
  const settings = organization.settings as { logo?: string | { id: string } } | null;
  if (settings?.logo) {
    const logoId = typeof settings.logo === "string" ? settings.logo : settings.logo?.id;
    if (logoId) {
      orgLogoUrl = `${config.directus.url}/assets/${logoId}?width=200&format=png&fit=inside&quality=80`;
    }
  }

  // Build organization address
  const addressParts = [organization.street_address, organization.city, organization.state, organization.zip].filter(Boolean);
  const orgAddress = addressParts.length > 0 ? addressParts.join(", ") : undefined;

  // Build organization URL (slug-based)
  const orgUrl = organization.slug ? `${config.public.appUrl}/${organization.slug}` : config.public.appUrl;

  // Get role details for email via REST API (core collections can't use readItem)
  let roleName = "Member";
  try {
    const roleResponse = await $fetch<{ data?: { name?: string } }>(`${config.directusUrl}/roles/${roleId}`, {
      headers: {
        Authorization: `Bearer ${config.directusToken}`,
      },
      params: {
        fields: "name",
      },
    });
    if (roleResponse?.data?.name) {
      roleName = roleResponse.data.name;
    }
  } catch (roleError) {
    console.warn("Could not fetch role name, using default:", roleError);
  }

  // One unique token per person.
  const tokens = people.map(() => randomBytes(32).toString("hex"));
  const rows = people.map((p, i) => ({
    email: p.email,
    organization: organizationId,
    role: roleId,
    invited_by: common.invitedByUserId,
    token: tokens[i]!,
    invitation_status: "pending" as const,
    expires_at: expiresAt.toISOString(),
    manager_permissions: common.managerPermissions ?? null,
    member_type: p.memberType,
    unit: p.unitId,
  }));

  // Create invitation records (use normalized email). One person keeps the
  // single create the one-at-a-time invite has always made.
  const created =
    rows.length === 1
      ? [await directus.request(createItem("hoa_invitations", rows[0]!))]
      : await directus.request(createItems("hoa_invitations", rows));
  const byEmail = new Map((created || []).map((c: any) => [String(c.email ?? ""), c]));

  // Demo guardrail: create the invitation records (so the UI reflects them) but
  // never actually email a stranger from a public demo org. Asked once.
  const blockEmail = await shouldBlockDemoEmail(organizationId);

  await Promise.all(
    people.map(async (p, i) => {
      const invitationUrl = `${orgUrl}/accept-invite?token=${tokens[i]}`;
      try {
        if (blockEmail) {
          console.log(`[demo] invitation email suppressed for demo org ${organizationId} → ${p.email}`);
          return;
        }
        await sendHoaInvitationEmail({
          to: p.email,
          firstName: p.firstName,
          lastName: p.lastName,
          organizationName: organization.name || "Unknown Organization",
          invitationUrl,
          inviterName: common.inviterName || "Admin",
          roleName: roleName,
          expiresAt: expiresAt.toISOString(),
          // Organization branding data
          orgLogoUrl,
          orgUrl,
          orgPhoneNumber: organization.phone || undefined,
          orgEmail: organization.email || undefined,
          orgAddress,
          orgLegalName: organization.legal_name || undefined,
          organizationId,
        });
        console.log("✅ Invitation email sent successfully to:", p.email);
      } catch (emailError: any) {
        console.error("❌ Failed to send invitation email:", emailError);
        // Don't fail the whole request if email fails
        // The invitation is still created and can be resent
      }
    })
  );

  return people.map((p, i) => {
    const c = (rows.length === 1 ? created[0] : byEmail.get(p.email)) as any;
    return { id: c?.id, email: c?.email ?? null, expires_at: (c?.expires_at as string) ?? rows[i]!.expires_at };
  });
}
