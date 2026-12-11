/**
 * The reads behind core/shared/billing/managed.ts: whose charges an owner's
 * representative may see and pay. Server token, scoped to one community and to
 * the caller's own unit links, so a resident's browser never decides it.
 */
import type { ReadSpec } from "#core/server/utils/directus-graphql";
import { managedChargeFor, managedOwners, managedUnitIds, type HouseholdLink, type ManagedOwner, type OwnLink } from "#core/shared/billing/managed";

/** The caller's links with billing turned on. Rides in a route's first batch, so everyone else pays no extra trip. */
export function billingLinksSpec(orgId: string, memberId: string): ReadSpec {
  return {
    collection: "hoa_member_units",
    filter: {
      member_id: { id: { _eq: memberId }, organization: { _eq: orgId } },
      member_type: { _eq: "representative" },
      can_manage_billing: { _eq: true },
    },
    fields: ["unit_id", "member_type", "end_date", "can_manage_billing"],
    limit: 200,
  };
}

/** The owners behind those links. No links, no read. */
export async function readManagedOwners(orgId: string, memberId: string, links: OwnLink[]): Promise<ManagedOwner[]> {
  const units = managedUnitIds(links);
  if (!units.length) return [];
  // Every link of anyone linked to a managed unit: their other ones say which home a charge with no unit belongs to.
  const { household } = await readItemsBatch({
    household: {
      collection: "hoa_member_units",
      filter: { member_id: { organization: { _eq: orgId }, units: { unit_id: { _in: units } } } },
      fields: ["unit_id.id", "unit_id.unit_number", "member_type", "is_primary_unit", "end_date", "member_id.id", "member_id.first_name", "member_id.last_name", "member_id.member_type"],
      limit: 1000,
    },
  });
  return managedOwners(units, (household ?? []) as HouseholdLink[], memberId);
}

/** The owner a charge is billed to, when the caller may pay it for them; else null. */
export async function ownerOfManagedCharge(orgId: string, memberId: string, chargeId: string): Promise<ManagedOwner | null> {
  const { links, charges } = await readItemsBatch({
    links: billingLinksSpec(orgId, memberId),
    charges: {
      collection: "payment_requests",
      filter: { _and: [{ id: { _eq: chargeId } }, { organization: { _eq: orgId } }, { status: { _neq: "draft" } }] },
      fields: ["id", "member", "unit"],
      limit: 1,
    },
  });
  const charge = ((charges ?? []) as Array<{ member?: unknown; unit?: unknown }>)[0];
  if (!charge) return null;
  const owners = await readManagedOwners(orgId, memberId, (links ?? []) as OwnLink[]);
  return managedChargeFor(owners, charge)?.owner ?? null;
}
