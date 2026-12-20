/**
 * A board approval's place in a meeting's papers (docs/spec-decision-track.md,
 * slice 2): the motion as an item on the AGENDA, the result as a row in the
 * MINUTES' Decisions callout. Both are written into the paper's working copy
 * (`blocks`), the way the editor saves it: a posted or approved paper keeps
 * showing what was posted until someone posts again, which is what the paper
 * routes do (a repost withdraws an approval). Nothing here touches
 * `posted_blocks`, the status, the PDF or any notice.
 *
 * Each write reads the paper, changes it and lands only if the row is as it was
 * read (its `date_updated`), trying again when an editor saved in between.
 */
import * as sdk from "@directus/sdk";
import type { H3Event } from "h3";
import { createAs } from "./create-as";
import { PAPER_FIELDS, PAPERS, blocksFromBody, paperKey, readPaper, stampOf, storedBlocks } from "./meeting-papers";
import type { PaperBlock, PaperKind } from "#core/shared/meetings/paper/blocks";
import { removeDecisionRow, removeMotionItem, withDecisionRow, withMotionItem, type MinutesDecision } from "#core/shared/meetings/paper/motions";

export type PaperWrite = "written" | "unchanged" | "missing";

const sameBlocks = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** One writer at a time per paper in this process; the conditional write covers the rest. */
const chains = new Map<string, Promise<unknown>>();
async function inTurn<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prior = chains.get(key) ?? Promise.resolve();
  const run = prior.catch(() => {}).then(fn);
  chains.set(key, run);
  try {
    return await run;
  } finally {
    if (chains.get(key) === run) chains.delete(key);
  }
}

/**
 * Change a paper's working blocks. `change` gets the blocks as they are (none
 * when there is no paper yet) and returns the new ones, or null to refuse.
 * With no paper: `create` false answers "missing"; true makes a draft with what
 * `change([])` gives. 409 when the paper stays busy, 400 past a paper limit.
 */
export async function editPaper(
  event: H3Event,
  orgId: string,
  meetingId: string,
  kind: PaperKind,
  change: (blocks: PaperBlock[]) => PaperBlock[] | null,
  opts: { create: boolean }
): Promise<PaperWrite> {
  const userId = String((await getUserSession(event))?.user?.id ?? "") || null;
  return inTurn(`${meetingId}:${kind}`, async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const row = await readPaper(orgId, meetingId, kind, false);
      if (!row) {
        if (!opts.create) return "missing";
        const next = change([]);
        if (!next) throw createError({ statusCode: 409, statusMessage: "That paper cannot take another row." });
        try {
          await createAs(PAPERS, { meeting: meetingId, organization: orgId, kind, paper_key: paperKey(meetingId, kind), status: "draft", blocks: blocksFromBody(next), posted_blocks: null }, userId, { query: { fields: [...PAPER_FIELDS] } });
          return "written";
        } catch (e: any) {
          // Someone made the paper first: read theirs and add to it.
          if (e?.errors?.[0]?.extensions?.code === "RECORD_NOT_UNIQUE") continue;
          throw e;
        }
      }
      const blocks = storedBlocks(row.blocks);
      const next = change(blocks);
      if (!next) throw createError({ statusCode: 409, statusMessage: "A Decisions table holds 50 rows: the minutes are full." });
      const clean = blocksFromBody(next);
      if (sameBlocks(blocks, clean)) return "unchanged";
      const stamp = stampOf(row);
      const landed = (await getTypedDirectus().request(
        (sdk as any).updateItems(PAPERS, { filter: { id: { _eq: row.id }, organization: { _eq: orgId }, ...(stamp ? { date_updated: { _eq: stamp } } : {}) }, limit: 1 }, { blocks: clean }, { fields: ["id"] })
      )) as unknown[];
      if (Array.isArray(landed) && landed.length) return "written";
    }
    throw createError({ statusCode: 409, statusMessage: "The meeting's paper is being edited. Try again in a moment." });
  });
}

/** Put the motion on a meeting's agenda (under "Motions"), or move it: the item is replaced by approval id. */
export const putMotionOnAgenda = (event: H3Event, orgId: string, meetingId: string, motion: { approvalId: string; text: string; note?: string | null }) =>
  editPaper(event, orgId, meetingId, "agenda", (b) => withMotionItem(b, motion), { create: true });

/** Take the motion off a meeting's agenda. A meeting with no agenda has nothing to take it from. */
export const takeMotionOffAgenda = (event: H3Event, orgId: string, meetingId: string, approvalId: string) =>
  editPaper(event, orgId, meetingId, "agenda", (b) => removeMotionItem(b, approvalId), { create: false });

/**
 * The decision as a row of the meeting's minutes. With no minutes yet the paper
 * is created as a draft holding that row, the way the first save of the editor
 * would; the editor opens it, and "Post" is still a person's step.
 */
export const putDecisionInMinutes = (event: H3Event, orgId: string, meetingId: string, decision: MinutesDecision) =>
  editPaper(event, orgId, meetingId, "minutes", (b) => withDecisionRow(b, decision), { create: true });

export const takeDecisionOutOfMinutes = (event: H3Event, orgId: string, meetingId: string, approvalId: string) =>
  editPaper(event, orgId, meetingId, "minutes", (b) => removeDecisionRow(b, approvalId), { create: false });
