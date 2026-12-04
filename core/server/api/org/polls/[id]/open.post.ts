/**
 * POST /api/org/polls/:id/open?confirm=0|1 — `{ orgId|slug }`
 * (docs/spec-decisions.md, "Opening a ballot").
 *
 * Puts a DRAFT decision to the community. Without `confirm=1` it changes
 * nothing and answers with the preflight the page shows in its confirm dialog:
 * for a ballot, the units on the eligibility list (every active unit), how many
 * have no current owner on file, the weighting in words (or why opening is
 * refused: some units weighted and some not), and the quorum and threshold in
 * words. With `confirm=1` it opens:
 *
 *   ballot  writes the `hoa_poll_eligible_units` snapshot (unit, number and
 *           weight, frozen), then sets `weighting`, `eligible_units`,
 *           `eligible_weight`, `opened_at` and `status` open
 *   poll    sets `opened_at` and `status` open
 *
 * and the reminder engine sends "opened". Only a draft opens: an open decision
 * is 409, and so is a closed one (a poll reopens through `/reopen`; a closed
 * ballot never does).
 *
 * After a successful open, every idea linked to the decision whose status may
 * go there moves to `voting` (docs/spec-ideas.md, "Statuses and the loop";
 * idea-loop.ts `moveIdeasToVoting`): a history row written once even when the
 * open is retried, no ledger row, and a notice to the author and supporters.
 * A failure there is logged and never fails the open.
 *
 * Who: whoever runs decisions (admin, board, `feedback` grant). Reads are one
 * request with the caller's role context, the linked ideas and their
 * supporters included.
 */
import { createItems, deleteItems, updateItem } from "@directus/sdk";
import { decisionViewerOf } from "#core/shared/decisions/access";
import { openPreflight } from "#core/shared/decisions/opening";
import { optionsOf } from "#core/shared/decisions/view";
import { eligibleRowsFrom } from "#core/shared/decisions/weighting";
import { kindOf } from "#core/shared/decisions/records";
import { moveIdeasToVoting, openIdeaSpecs } from "#core/server/utils/idea-loop";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event)) ?? {};
  const pollId = decisionParam(event);
  const orgId = await decisionOrgId({ orgId: body.orgId, slug: body.slug });
  const q = getQuery(event);
  const confirm = String(q.confirm ?? body.confirm ?? "0") === "1" || body.confirm === true;
  const session = await requireUserSession(event);
  const now = new Date();

  const { context, rows } = await getRoleContextWith(event, orgId, { ...openSpecs(orgId, pollId), ...openIdeaSpecs(orgId, pollId) });
  const viewer = decisionViewerOf(context);
  if (!viewer.runs) {
    throw createError({ statusCode: 403, statusMessage: "Only whoever runs this community's decisions opens one." });
  }
  const poll = rows.dec_poll?.[0];
  if (!poll) throw createError({ statusCode: 404, statusMessage: "No such decision in this community." });
  const kind = kindOf(poll);

  if (poll.status !== "draft") {
    const closed = poll.status === "closed";
    throw createError({
      statusCode: 409,
      statusMessage: !closed
        ? "This decision is already open."
        : kind === "ballot"
          ? "A closed ballot cannot be reopened. To ask again, open a new ballot."
          : "This poll is closed; reopen it instead.",
      data: { reason: !closed ? "already_open" : kind === "ballot" ? "ballot_final" : "closed" },
    });
  }

  const options = optionsOf(rows.dec_options ?? []);
  const { preflight, entries } = openPreflight({
    decision: { ...poll, kind },
    optionCount: options.length,
    units: rows.dec_units ?? [],
    links: rows.dec_owners ?? [],
    now,
  });

  if (!confirm) return { opened: false, preflight };
  if ("reason" in preflight) {
    throw createError({
      statusCode: 409,
      statusMessage: preflight.sentence,
      data: { reason: preflight.reason, units: preflight.units },
    });
  }

  const directus = getTypedDirectus();
  const openedAt = now.toISOString();
  if (preflight.kind === "ballot") {
    const stale = (rows.dec_stale ?? []).map((r: any) => String(r.id)).filter(Boolean);
    if (stale.length) await directus.request(deleteItems("hoa_poll_eligible_units", stale));
    await directus.request(createItems("hoa_poll_eligible_units", eligibleRowsFrom(entries, { poll: pollId, organization: orgId }) as any));
    await directus.request(
      updateItem("hoa_polls", pollId, {
        status: "open",
        opened_at: openedAt,
        weighting: preflight.weighting,
        eligible_units: preflight.eligibleUnits,
        eligible_weight: preflight.eligibleWeight,
      } as any)
    );
  } else {
    await directus.request(updateItem("hoa_polls", pollId, { status: "open", opened_at: openedAt } as any));
  }

  await notifyReminderEvent(orgId, { collection: "hoa_polls", id: pollId }, "opened");

  // The ideas put to this vote say so now. Never fails the open.
  let ideas: { moved: string[]; notified: number } = { moved: [], notified: 0 };
  try {
    ideas = await moveIdeasToVoting(orgId, pollId, rows, String((session.user as any)?.id ?? "") || null, openedAt);
  } catch (e: any) {
    console.error("[polls/open] linked ideas not moved to voting:", e?.message ?? String(e));
  }
  return { opened: true, openedAt, preflight, ideasMoved: ideas.moved };
});
