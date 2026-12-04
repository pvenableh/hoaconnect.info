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
 * The JSON `options` column is still required, so it is written as a mirror
 * of keys and labels until step 6 drops it.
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

import { createItem, createItems, deleteItem } from "@directus/sdk";
import { decisionOptionId } from "#core/server/utils/decision-ids";
import { draftFields, normalizeOptions, optionsMirror } from "#core/shared/decisions/editing";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = (await readBody(event)) ?? {};

  const orgId = await resolveOrgId({ orgId: body?.orgId, slug: body?.slug });
  if (!orgId) {
    throw createError({ statusCode: 400, statusMessage: "orgId or slug is required" });
  }

  await requirePollManage(event, orgId);

  const kind = body?.kind === "ballot" ? "ballot" : "poll";
  if (body?.kind != null && body.kind !== "poll" && body.kind !== "ballot") {
    throw createError({ statusCode: 400, statusMessage: "A decision is a poll or a ballot.", data: { reason: "kind" } });
  }
  const fields = draftFields(body, kind, "create");
  if ("reason" in fields) throw createError({ statusCode: 400, statusMessage: fields.sentence, data: { reason: fields.reason } });
  // Options are normalized here rather than trusted: their keys become what
  // every vote row and every ledger tally is written against.
  const options = normalizeOptions(body?.options);
  if ("reason" in options) throw createError({ statusCode: 400, statusMessage: options.sentence, data: { reason: options.reason } });

  const directus = getTypedDirectus();
  const created = (await directus.request(
    createItem("hoa_polls", {
      ...fields.value,
      kind,
      options: optionsMirror(options.value),
      status: "draft",
      // From the resolved org, never from the body — the only thing standing
      // between a poll and the wrong community is that this line is not
      // `body.organization`.
      organization: orgId,
    } as any)
  )) as any;
  const id = String(created?.id ?? "");
  if (!id) throw createError({ statusCode: 502, statusMessage: "Couldn't create the decision. Try again." });

  try {
    await directus.request(
      createItems(
        "hoa_poll_options",
        options.value.map((o) => ({ id: decisionOptionId(id, o.key), poll: id, organization: orgId, ...o })) as any
      )
    );
  } catch (e) {
    // A decision with no option rows would read from its mirror and could
    // never gain files; take it back rather than leave it half made.
    await directus.request(deleteItem("hoa_polls", id)).catch(() => {});
    throw e;
  }

  // A draft says nothing; opening it announces it (open.post.ts).
  return { id, kind, status: "draft" as const };
});
