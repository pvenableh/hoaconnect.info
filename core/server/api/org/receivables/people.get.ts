/**
 * GET /api/org/receivables/people?orgId= — the households and units a
 * recorder picks from in the Record payment sheet and the Statements tab
 * (docs/spec-receivables.md §6). Receivables read, then the module check.
 *
 * A manager with `billing` may hold no Directus read of `hoa_members` or
 * `hoa_units` (the directory is another grant), so the sheet asks here rather
 * than reading the collections itself. Names and ids only: no contact details.
 *
 * One Directus request (readItemsBatch): the shared specs (whose memberships
 * are the households) and the community's units.
 */
export default defineEventHandler(async (event) => {
  const { orgId } = await receivablesOrgId(event);
  const read = await readItemsBatch<string>({
    ...receivablesSpecs(orgId),
    units: {
      collection: "hoa_units",
      fields: ["id", "unit_number"],
      filter: { organization: { _eq: orgId } },
      sort: ["unit_number"],
      limit: -1,
    },
  });
  await receivablesViewer(event, orgId, read);

  const households = (read.members as any[])
    .filter((m) => m?.status !== "archived")
    .map((m) => ({ id: String(m.id), name: memberName(m) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const units = (read.units as any[]).map((u) => ({ id: String(u.id), unitNumber: u.unit_number ?? null }));
  return { households, units };
});
