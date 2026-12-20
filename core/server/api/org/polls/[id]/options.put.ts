/**
 * PUT /api/org/polls/:id/options — `{ orgId|slug, options: [...] }`
 * (docs/spec-decisions.md, "Routes").
 *
 * The full option list of a DRAFT, in ballot order: add, edit, remove and
 * reorder in one call. Each option is `{ key?, label, summary?, tags?, cost?,
 * cost_note? }` (editing.ts `normalizeOptions`): one sent with its key keeps
 * its row and its images and attachments; one sent without gets a new key; an
 * option left out is deleted with its files. Rows are written with the id
 * `decisionOptionId(poll, key)`.
 *
 * 409 `locked` once the decision is open: a vote was cast against what the
 * options said. Who: whoever runs decisions. Reads are one request.
 */
import { createItems, deleteItems, updateItem } from "@directus/sdk";
import { decisionOptionId } from "#core/server/utils/decision-ids";
import { decisionFileSpecs, removeDecisionFiles } from "#core/server/utils/decision-files";
import { loadDecisionToEdit, OPTION_FIELDS } from "#core/server/utils/decision-reads";
import { normalizeOptions, optionChanged } from "#core/shared/decisions/editing";
import { refId } from "#core/shared/decisions/records";
import { optionsOf } from "#core/shared/decisions/view";

export default defineEventHandler(async (event) => {
  const body = ((await readBody(event)) ?? {}) as Record<string, any>;
  const pollId = decisionParam(event);
  const orgId = await decisionOrgId({ orgId: body.orgId, slug: body.slug });

  const ofPoll = { poll: { _eq: pollId }, organization: { _eq: orgId } };
  const { poll, rows } = await loadDecisionToEdit(
    event,
    orgId,
    pollId,
    {
      dec_options: { collection: "hoa_poll_options", filter: ofPoll, fields: [...OPTION_FIELDS], sort: ["sort"], limit: -1 },
      ...decisionFileSpecs(orgId, pollId),
      // The options with questions: their keys are not given to a new option.
      dec_questions: {
        collection: "hoa_comments",
        filter: { organization: { _eq: orgId }, target_collection: { _eq: "hoa_polls" }, target_id: { _eq: pollId }, option_id: { _nnull: true } },
        fields: ["option_id"],
        limit: -1,
      },
    },
    { draftOnly: true }
  );

  const asked = (rows.dec_questions ?? []).map((c: any) => String(c.option_id ?? "")).filter(Boolean);
  const checked = normalizeOptions(body.options, asked);
  if ("reason" in checked) throw createError({ statusCode: 400, statusMessage: checked.sentence, data: { reason: checked.reason } });
  const next = checked.value;

  const existing = new Map<string, any>((rows.dec_options ?? []).map((r: any) => [String(r.key), r]));
  const keep = new Set(next.map((o) => o.key));
  const removed = [...existing.values()].filter((r) => !keep.has(String(r.key)));
  const removedIds = new Set(removed.map((r) => String(r.id)));
  const orphaned = [...(rows.dec_images ?? []), ...(rows.dec_attachments ?? [])]
    .filter((j: any) => removedIds.has(String(refId(j.hoa_poll_options_id))))
    .map((j: any) => j.directus_files_id);

  const directus = getTypedDirectus();
  // The junction rows go with their option (CASCADE); the files are deleted below.
  if (removed.length) await directus.request(deleteItems("hoa_poll_options", [...removedIds]));
  const created = next.filter((o) => !existing.has(o.key));
  if (created.length) {
    await directus.request(
      createItems("hoa_poll_options", created.map((o) => ({ id: decisionOptionId(pollId, o.key), poll: pollId, organization: orgId, ...o })) as any)
    );
  }
  for (const o of next) {
    const before = existing.get(o.key);
    if (!before || !optionChanged(before, o)) continue;
    const { key: _key, ...fields } = o;
    await directus.request(updateItem("hoa_poll_options", String(before.id), fields as any));
  }
  await removeDecisionFiles(orgId, orphaned);

  const written = next.map((o) => ({ id: existing.get(o.key)?.id ?? decisionOptionId(pollId, o.key), ...o }));
  return { id: pollId, options: optionsOf(written), removed: removed.map((r) => String(r.key)) };
});
