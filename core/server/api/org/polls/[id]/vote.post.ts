/**
 * POST /api/org/polls/:id/vote — `{ orgId|slug, optionIds, unitId? }`
 * (docs/spec-decisions.md, "Routes").
 *
 * Checks that the decision is open, its deadline has not passed, the caller is
 * in its audience and (a ballot) currently owns an eligible unit; then creates
 * or updates the member's (poll) or the unit's (ballot) row, appends to the
 * vote log, and tells the unit's other owners. Answers with the decision as
 * the caller now sees it, so the page needs no second read.
 *
 * A ballot is one choice per unit, set by any current owner and changeable by
 * any of them until the deadline. An owner's representative with voting turned
 * on shares it, and may change only what they cast themselves. A poll is the member's own, changeable until
 * it closes, and on a multiple-choice poll `optionIds` is the whole new choice.
 */
import { currentOwnedUnitIds, decideBallotVote, decidePollVote } from "#core/shared/decisions/access";
import { decisionView } from "#core/shared/decisions/view";
import { fullName } from "#core/shared/members/display-name";
import { refId } from "#core/shared/decisions/records";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event)) ?? {};
  const pollId = decisionParam(event);
  const orgId = await decisionOrgId({ orgId: body.orgId, slug: body.slug });
  const now = new Date();
  const loaded = await loadDecision(event, orgId, pollId, now);
  const { view, viewer, caller, rows } = loaded;
  const decision = rows.decision;

  const optionIds = readOptionIds(body);
  const keys = new Set(view.options.map((o) => o.key));
  if (!optionIds.length) throw badRequest("Choose an option.");
  if (optionIds.some((k) => !keys.has(k))) throw badRequest("That option is not on this decision.");
  if (!view.allow_multiple && optionIds.length > 1) throw badRequest("Choose one option.");

  const memberId = caller.memberId;
  const respond = (action: "cast" | "changed" | null, next: Partial<typeof rows>) => ({
    action,
    decision: decisionView({ ...rows, ...next }, caller),
  });

  if (view.kind === "ballot") {
    const votedUnitIds = rows.votes.map((v) => refId(v.unit)).filter((u): u is string => !!u);
    const decided = decideBallotVote({
      decision,
      viewer,
      links: caller.links,
      eligibleUnitIds: rows.eligible.map((e) => refId(e.unit)).filter((u): u is string => !!u),
      votedUnitIds,
      setByOthersUnitIds: rows.votes
        .filter((v) => !memberId || refId(v.cast_by as never) !== memberId)
        .map((v) => refId(v.unit))
        .filter((u): u is string => !!u),
      unitId: typeof body.unitId === "string" && body.unitId.trim() ? body.unitId.trim() : null,
      now,
    });
    if ("reason" in decided) throw refused(decided.reason);
    if (!memberId) throw refused("inactive");

    const isOwner = currentOwnedUnitIds(caller.links, now).includes(decided.unitId);
    const existing = rows.votes.find((v) => refId(v.unit) === decided.unitId) ?? null;
    const written = await writeBallotVote({ orgId, pollId, unitId: decided.unitId, optionId: optionIds[0]!, memberId, existing, isOwner, now });
    if (!written.action) return respond(null, {});

    const logged = await appendVoteLog({ orgId, pollId, unitId: decided.unitId, memberId, action: written.action, optionIds, at: now });
    const actorName = fullName(loaded.me) || fullName(loaded.session.user) || (isOwner ? "A co-owner" : "The owner's representative");
    await notifyCoOwners({
      orgId,
      pollId,
      pollTitle: view.title,
      unitId: decided.unitId,
      unitNumber: rows.eligible.find((e) => refId(e.unit) === decided.unitId)?.unit_number ?? null,
      optionLabel: view.options.find((o) => o.key === optionIds[0])?.label ?? optionIds[0]!,
      action: written.action,
      actorName,
      actorUserId: loaded.userId || null,
      now,
    });

    const castBy = { id: memberId, first_name: loaded.me?.first_name ?? null, last_name: loaded.me?.last_name ?? null };
    const row = { ...written.row, cast_by: castBy };
    return respond(written.action, {
      votes: [...rows.votes.filter((v) => v.id !== row.id && refId(v.unit) !== decided.unitId), row],
      log: logged ? [{ ...logged, member: castBy }, ...(rows.log ?? [])] : rows.log,
    });
  }

  const mine = rows.votes.filter((v) => refId(v.user) === loaded.userId);
  const decided = decidePollVote(decision, viewer, mine.length > 0, now);
  if ("reason" in decided) throw refused(decided.reason);
  if (!memberId) throw refused("inactive");

  const written = await writePollVote({
    orgId,
    pollId,
    memberId,
    userId: loaded.userId,
    allowMultiple: view.allow_multiple,
    mine,
    optionIds,
    now,
  });
  if (!written.changed) return respond(null, {});
  await appendVoteLog({ orgId, pollId, unitId: null, memberId, action: decided.action, optionIds, at: now });
  return respond(decided.action, {
    votes: [...rows.votes.filter((v) => !mine.includes(v)), ...written.rows],
  });
});

function readOptionIds(body: any): string[] {
  const raw = Array.isArray(body?.optionIds) ? body.optionIds : body?.optionId != null ? [body.optionId] : [];
  return [...new Set(raw.map((k: unknown) => String(k ?? "").trim()).filter(Boolean))] as string[];
}

function badRequest(message: string) {
  return createError({ statusCode: 400, statusMessage: message });
}
