/**
 * PUT /api/org/meetings/[id]/papers/[kind] — { orgId, blocks, date_updated? }:
 * save the DRAFT of a meeting's agenda or minutes, whole
 * (docs/plan-meeting-papers.md §8). Members keep seeing the posted version.
 *
 * Gate: requireMeetingsWork. The blocks are normalized (unknown fields
 * stripped, limits enforced: 400 naming the limit). Saving over an existing
 * paper needs the `date_updated` the editor last read; a different one is a 409
 * (two editors do not overwrite each other) and the first save of a paper sends
 * none. The create is authored as the caller, and the (meeting, kind) pair is
 * unique (`paper_key`), so two first saves cannot both win.
 */
import * as sdk from "@directus/sdk";
import { z } from "zod";
import { readBeforeGate, requireOrgId } from "#core/server/utils/area-reads";
import { createAsCaller } from "#core/server/utils/create-as";
import { meetingByIdSpec } from "#core/server/utils/meeting-audience";
import { requireMeetingsWork } from "#core/server/utils/meeting-access";
import { PAPER_FIELDS, PAPERS, blocksFromBody, paperForWork, paperKey, paperKindParam, readPaper, sameInstant, staleError, stampOf } from "#core/server/utils/meeting-papers";

const body = z.object({ blocks: z.array(z.unknown()), date_updated: z.string().max(40).nullable().optional() });
const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  const meetingId = String(getRouterParam(event, "id") || "");
  const kind = paperKindParam(event);
  const read = await readBeforeGate(event, orgId, { meeting: meetingByIdSpec(orgId, meetingId) });
  await requireMeetingsWork(event, orgId);

  const parsed = body.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: "Send the paper's blocks." });
  const blocks = blocksFromBody(parsed.data.blocks);

  const meeting = (await read.rows()).meeting?.[0];
  if (!meeting || idOf(meeting.organization) !== orgId) throw createError({ statusCode: 404, message: "Meeting not found" });

  const existing = await readPaper(orgId, meetingId, kind, false);
  const query = { fields: [...PAPER_FIELDS] };
  if (existing) {
    if (!sameInstant(stampOf(existing), parsed.data.date_updated)) throw staleError(existing);
    const saved = (await getTypedDirectus().request((sdk as any).updateItem(PAPERS, existing.id, { blocks }, query))) as Record<string, unknown>;
    return { kind, paper: paperForWork({ ...existing, ...saved }) };
  }
  if (parsed.data.date_updated) throw createError({ statusCode: 409, message: "This paper was removed. Reload to start again." });
  try {
    const created = await createAsCaller(event, PAPERS, { meeting: meetingId, organization: orgId, kind, paper_key: paperKey(meetingId, kind), status: "draft", blocks, posted_blocks: null }, { query });
    return { kind, paper: paperForWork(created) };
  } catch (e: any) {
    // A second first save lost the race on (meeting, kind): the other editor's paper is the latest.
    const code = e?.errors?.[0]?.extensions?.code;
    if (code === "RECORD_NOT_UNIQUE") {
      const winner = await readPaper(orgId, meetingId, kind, false);
      if (winner) throw staleError(winner);
    }
    throw e;
  }
});
