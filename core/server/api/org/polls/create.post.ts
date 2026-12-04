/**
 * POST /api/org/polls/create
 *
 * Draft a question for the community: a poll or a ballot
 * (docs/spec-decisions.md, "Routes"). It is created as a DRAFT, always, and
 * put to the community by `POST /api/org/polls/:id/open`, which for a ballot
 * shows the preflight and freezes the eligibility list. A ballot cannot be
 * opened any other way (a closed one never reopens), so create no longer
 * opens anything, whatever the body asks.
 *
 * Body: `{ orgId|slug, kind?, title, description?, body?, options, closes_at?,
 * target_audience?, allow_multiple?, is_anonymous?, results_visibility?,
 * quorum_percent?, threshold_percent?, threshold_base? }`. `options` is the
 * rich list `PUT /:id/options` takes (editing.ts `normalizeOptions`); each
 * becomes a `hoa_poll_options` row whose id is `decisionOptionId(poll, key)`.
 * There is no JSON `options` column any more (scripts/drop-poll-options-column.ts).
 *
 * `usePolls().createPoll()` was a client-side Directus insert, which works for
 * an org admin and fails on a toast for the one party the `feedback` grant was
 * built to include: a property manager's role policy has no `hoa_polls` at all,
 * deliberately — a role permission is identical across every community that
 * manager works for and no admin can switch it off. So the page offered a
 * manager holding the grant a "New poll" button that Directus would refuse.
 * That is the same shape of bug as `25fa1a8`, where the UI offered an admin a
 * ballot the permissions declined.
 *
 * The fix is not a wider Directus policy. It is this route: the grant is read
 * per community, by the same `canManage` the page renders its button from, and
 * the insert runs with the admin token. **A poll a manager creates is therefore
 * indistinguishable from one an admin created** — same collection, same fields,
 * same `organization`. Nothing downstream needs to know which hat opened it.
 *
 * ── Why no ledger entry ─────────────────────────────────────────────────────
 *
 * Deliberate, and the boundary is the one in `core/shared/ledger/entry.ts`: an
 * entry records an OUTCOME. Asking a question is not one. A poll that opens and
 * never closes decided nothing, so there is nothing a board or a successor
 * would need to prove about it — and `poll_closed` already carries the title,
 * the full tally and the scheduled close date, so a created-poll row would add
 * nothing to the record except noise in the community's feed. This is the same
 * call `document_published` makes when it writes on publish and not on upload.
 */

import { createDraftDecision } from "#core/server/utils/decision-create";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = (await readBody(event)) ?? {};

  const orgId = await resolveOrgId({ orgId: body?.orgId, slug: body?.slug });
  if (!orgId) {
    throw createError({ statusCode: 400, statusMessage: "orgId or slug is required" });
  }

  await requirePollManage(event, orgId);

  // The checks and the writes are decision-create.ts's, shared with an idea
  // put to a vote (POST /api/org/ideas/:id/decision).
  // A draft says nothing; opening it announces it (open.post.ts).
  return createDraftDecision(orgId, body);
});
