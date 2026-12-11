/**
 * What an HOA Member reads of other people (scripts/setup-directus-permissions.ts).
 *
 * The directory is names, roles and residency. A co-member's email, phone,
 * mailing address and balances are not theirs to read through Directus, nor are
 * another household's unit record, vehicles and pets, nor a document that is not
 * published.
 * Admins keep all of it through their own policy.
 *
 * A person's OWN member rows keep every field. Directus gives one rule one
 * field list, so that is a second policy, held by the same roles: Directus
 * unions policies and answers null for a field a row's rules do not grant.
 *
 * Pure: no Directus.
 */

/** hoa_members fields any co-member may read. */
export const DIRECTORY_FIELDS = [
  "id", "status", "sort", "date_created", "date_updated", "user", "organization", "role",
  "first_name", "last_name", "member_type", "units", "board_member_terms",
];

export const OWN_RECORD_POLICY = {
  id: "7c1f0a52-3d4b-4c8e-9a61-5f2b8d0e4a19",
  name: "HOA Member Own Record",
} as const;

export const OWN_MEMBER_ROWS = { user: { _eq: "$CURRENT_USER" } } as const;

const MY_COMMUNITIES = { _in: "$CURRENT_USER.hoa_members.organization" } as const;

/** A unit the caller lives in or owns now. */
export const MY_UNIT_ROWS = {
  members: {
    _and: [
      { member_id: { user: { _eq: "$CURRENT_USER" } } },
      { _or: [{ end_date: { _null: true } }, { end_date: { _gte: "$NOW" } }] },
    ],
  },
} as const;

/** A vehicle or pet on the caller's own member row, or at one of their units. */
export const MY_HOUSEHOLD_ROWS = {
  _or: [{ member_id: { user: { _eq: "$CURRENT_USER" } } }, { unit_id: MY_UNIT_ROWS }],
} as const;

export const PUBLISHED_DOCUMENTS = {
  _and: [{ organization: MY_COMMUNITIES }, { status: { _eq: "published" } }],
} as const;

/** System collections the member policy read whole, with no filter. Nothing in the app reads them. */
export const MEMBER_REMOVED_SYSTEM_READS = ["directus_comments", "directus_panels", "directus_dashboards"] as const;
