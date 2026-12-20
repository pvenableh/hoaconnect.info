/**
 * POST /api/org/board-approvals/:id/close — `{ orgId|slug, tabled?, note?, movedBy?, secondedBy?, votes? }`:
 * close the board's vote (docs/spec-decision-track.md, slice 2). `movedBy`,
 * `secondedBy` and `votes` are the hand vote's (see hand-vote) and may ride along.
 *
 * Applies the rule to the named votes and the current seats (`boardOutcome`):
 * a `board_vote` passes only when every seat votes yes; a `meeting_vote` by
 * majority of the seats voting, with at least half of all seats voted.
 * Sets status, yes/no/abstain, decided_at/by, moved and seconded; writes the
 * `board_approval_*` ledger row with the roll call by name; moves the idea as a
 * sign-off does; and for a `meeting_vote` adds the row to that meeting's
 * MINUTES (see board-approval-papers: the working copy, created as a draft when
 * there are no minutes yet). `tabled: true` (a note is required) keeps the
 * approval open for another meeting, clears the votes so the next meeting votes
 * fresh, and keeps the roll call in the ledger and the minutes.
 *
 * Who: a board seat or an admin; for a `meeting_vote` also whoever runs meetings.
 * 409s, each with `data.reason`: `method` (a sign-off has no vote), `already_decided`,
 * `needs_meeting`, `quorum` (a meeting's vote closes only once the meeting's quorum is
 * recorded as met; tabling does not need it), `changed`.
 * The approval is written only if it is still as it was read; a failed ledger
 * write, minutes row or idea move does not undo the answer and is reported.
 */
import { buildBoardApprovalEntry } from "#core/shared/ledger/entries";
import { fullName } from "#core/shared/members/display-name";
import { rollCallText } from "#core/shared/track/board-rule";
import { DECIDE_REFUSAL_TEXT, isOpenApproval } from "#core/shared/track/approval";
import { MAX_APPROVAL_NOTE_LENGTH } from "#core/shared/track/records";
import { approvalOut, approvalsSpec, oneApprovalAtATime, updateApprovalIf } from "#core/server/utils/board-approvals";
import { approvalOrgId } from "#core/server/utils/board-approval-reads";
import { followIdea } from "#core/server/utils/board-approval-follow";
import { handPatch, overlayVotes, parseHand } from "#core/server/utils/board-approval-hand";
import { putDecisionInMinutes } from "#core/server/utils/board-approval-papers";
import { approvalAnswer, loadVoteApproval } from "#core/server/utils/board-approval-view";
import { clearVotes, namedVotes, outcomeOf, votesSpec, writeVotes } from "#core/server/utils/board-approval-votes";

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await approvalOrgId({ orgId: raw.orgId, slug: raw.slug });
  const loaded = await loadVoteApproval(event, orgId);
  const { id, approval, viewer, userId, sessionUser, seats, rows } = loaded;
  const method = String(approval.method ?? "sign_off");
  if (method === "sign_off") throw createError({ statusCode: 409, statusMessage: "A sign-off has no vote to close. Approve, Not approved or Table it.", data: { reason: "method" } });
  const mayClose = method === "meeting_vote" ? viewer.decides || viewer.meetings : viewer.decides;
  if (!mayClose) throw createError({ statusCode: 403, statusMessage: "Only a board member or an administrator closes the board's vote." });
  if (!isOpenApproval(approval.status)) throw createError({ statusCode: 409, statusMessage: DECIDE_REFUSAL_TEXT.already_decided, data: { reason: "already_decided" } });

  const tabling = raw.tabled === true;
  const text = typeof raw.note === "string" ? raw.note.trim() : "";
  if (text.length > MAX_APPROVAL_NOTE_LENGTH) throw createError({ statusCode: 400, statusMessage: DECIDE_REFUSAL_TEXT.note_too_long, data: { reason: "note_too_long" } });
  if (tabling && !text) throw createError({ statusCode: 400, statusMessage: DECIDE_REFUSAL_TEXT.note_required, data: { reason: "note_required" } });
  const hand = parseHand(raw, seats);
  const meeting = approval.meeting?.id ? approval.meeting : null;
  if (method === "meeting_vote") {
    if (!meeting) throw createError({ statusCode: 409, statusMessage: "Put it on a board meeting first.", data: { reason: "needs_meeting" } });
    if (!tabling && meeting.quorum !== "met") {
      throw createError({ statusCode: 409, statusMessage: "Record that the meeting had a quorum before closing the vote.", data: { reason: "quorum" } });
    }
  }

  return oneApprovalAtATime(id, async () => {
    // Read again inside the lock: a vote or a close may have landed since the caller's read.
    const fresh = await readItemsBatch({ approval: approvalsSpec(orgId, { id: { _eq: id } }), votes: votesSpec(orgId, id) });
    const current = fresh.approval?.[0];
    if (!current || !isOpenApproval(current.status) || String(current.method ?? "sign_off") !== method) {
      throw createError({ statusCode: 409, statusMessage: DECIDE_REFUSAL_TEXT.already_decided, data: { reason: "already_decided" } });
    }
    let counted = overlayVotes(namedVotes(fresh.votes), hand);
    if (hand.votes?.length) await writeVotes(orgId, id, hand.votes);

    const now = new Date().toISOString();
    const settle = (votes: typeof counted) => {
      const outcome = outcomeOf(method, seats, votes);
      const to = tabling ? ("tabled" as const) : outcome.result;
      const note = to === "tabled" ? text : text || outcome.sentence.slice(0, MAX_APPROVAL_NOTE_LENGTH) || null;
      const patch = {
        status: to,
        note: to === "passed" ? text || null : note,
        yes: to === "tabled" ? 0 : outcome.yes,
        no: to === "tabled" ? 0 : outcome.no,
        abstain: to === "tabled" ? 0 : outcome.abstain,
        decided_at: now,
        decided_by: userId,
        ...handPatch(hand),
      };
      return { outcome, to, note, patch };
    };
    let { outcome, to, note, patch } = settle(counted);
    const landed = await updateApprovalIf(
      orgId,
      id,
      { status: { _eq: current.status }, decided_at: current.decided_at ? { _eq: current.decided_at } : { _null: true } },
      patch
    );
    if (!landed) throw createError({ statusCode: 409, statusMessage: DECIDE_REFUSAL_TEXT.already_decided, data: { reason: "changed" } });
    // A director's vote written after the read above, and checked against the
    // approval before this write landed, was answered as counted: count it.
    // Votes after this write see the vote closed and take themselves back.
    if (!tabling) {
      const after = overlayVotes(namedVotes((await readItemsBatch({ votes: votesSpec(orgId, id) })).votes), hand);
      const key = (vs: typeof counted) => vs.map((v) => `${v.memberId}:${v.vote}`).sort().join("|");
      if (key(after) !== key(counted)) {
        counted = after;
        const again = settle(after);
        if (await updateApprovalIf(orgId, id, { status: { _eq: to }, decided_at: { _eq: now } }, again.patch)) ({ outcome, to, note, patch } = again);
      }
    }
    if (to === "tabled") await clearVotes(orgId, id).catch((e) => console.error("[board-approvals/close] votes not cleared:", e?.message ?? e));

    const nameOf = (m: string | null | undefined, was: any) => (m === undefined ? (was?.id ? `${was.first_name ?? ""} ${was.last_name ?? ""}`.trim() : "") : m ? (seats.find((s) => s.memberId === m)?.name ?? "") : "");
    const movedName = nameOf(hand.movedBy, current.moved_by);
    const secondedName = nameOf(hand.secondedBy, current.seconded_by);
    const person = (m: string | null | undefined, was: any, name: string) => (m === undefined ? (was ?? null) : m ? { id: m, first_name: name, last_name: "" } : null);
    const closed = {
      ...current,
      ...patch,
      moved_by: person(hand.movedBy, current.moved_by, movedName),
      seconded_by: person(hand.secondedBy, current.seconded_by, secondedName),
      decided_by: { id: userId, ...rows.me?.[0] },
    };
    const out = approvalOut(closed)!;
    const organizationName = rows.org?.[0]?.name ?? null;
    const roll = {
      yes: outcome.yesNames,
      no: outcome.noNames,
      abstain: outcome.abstainNames,
      notVoting: outcome.notVoting,
      sentence: to === "tabled" ? `Tabled.${rollCallText(outcome) ? ` ${rollCallText(outcome)}` : ""}` : outcome.sentence,
    };

    let recorded = false;
    try {
      await writeAuditEntry(
        buildBoardApprovalEntry({
          organizationId: orgId,
          organizationName,
          approval: { approvalId: id, ...out },
          status: to,
          note: to === "passed" ? text || null : note,
          rollCall: roll,
          actor: { userId, name: fullName(rows.me?.[0]) || fullName(sessionUser) || sessionUser?.email || "A board member", email: sessionUser?.email ?? null },
          occurredAt: now,
        })
      );
      recorded = true;
    } catch (e: any) {
      console.error("[board-approvals/close] ledger write failed:", e);
    }

    const followed = await followIdea({ orgId, ideaId: out.idea?.id, to, note: to === "passed" ? text || null : note, userId, sessionUser, organizationName, me: rows.me?.[0] });
    if (followed.ledgerFailed) recorded = false;

    let minutes: "written" | "unchanged" | "missing" | "none" = "none";
    let minutesError: string | null = null;
    if (method === "meeting_vote" && meeting) {
      try {
        minutes = await putDecisionInMinutes(event, orgId, meeting.id, {
          approvalId: id,
          motion: out.motion,
          rollCall: rollCallText(outcome),
          movedBy: movedName,
          seconded: secondedName,
          result: to,
          tally: to === "tabled" ? null : outcome.tally,
        });
      } catch (e: any) {
        console.error("[board-approvals/close] minutes row not written:", e?.message ?? e);
        minutesError = "The vote is recorded, but its row could not be added to the minutes. Open the meeting's minutes and add it.";
      }
    }

    const answer = approvalAnswer(closed, { seats, votes: to === "tabled" ? [] : counted, userId, viewer });
    return { ...answer, recorded, ideaMoved: followed.ideaMoved, ideaError: followed.ideaError, minutes, minutesError, outcome: { sentence: outcome.sentence, tally: outcome.tally, notVoting: outcome.notVoting } };
  });
});
