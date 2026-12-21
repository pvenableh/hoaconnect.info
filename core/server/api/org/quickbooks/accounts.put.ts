/**
 * PUT /api/org/quickbooks/accounts — { orgId, answers: [{ key, qboId | null }] }
 * (spec-quickbooks-push §2.3). Admin. Only keys and ids the company offered are
 * saved; null removes the choice.
 */
import { createItems, deleteItem, updateItem } from "@directus/sdk";
import { readAccountMap } from "#core/server/quickbooks/account-map";
import { pushGate, refuseSetup } from "#core/server/quickbooks/setup";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const { orgId, link } = await pushGate(event, raw?.orgId, "canMapAccounts", "Choosing accounts");
  const answers = Array.isArray(raw?.answers) ? (raw.answers as Array<{ key?: unknown; qboId?: unknown }>) : null;
  if (!answers || answers.length > 200) refuseSetup(400, "bad_answers", "Nothing to save.");
  const { questions, names, rows, tracking } = await readAccountMap(orgId, link);

  const creates: Array<Record<string, unknown>> = [];
  const updates: Array<[string, Record<string, unknown>]> = [];
  const removes: string[] = [];
  for (const a of answers!) {
    const q = questions.find((x) => x.key === a.key);
    if (!q) refuseSetup(400, "bad_answers", "That question is not one of this community's.");
    const qboId = typeof a.qboId === "string" && a.qboId ? a.qboId : null;
    if (qboId && !q!.options.some((o) => o.id === qboId)) refuseSetup(400, "bad_answers", "That choice is not in your QuickBooks company.");
    const mapKey = `${link.id}:${q!.role}:${q!.fundId ?? "any"}:any`;
    const have = rows.find((r) => r.key === mapKey);
    if (!qboId) {
      if (have) removes.push(have.id);
      continue;
    }
    const value = { qbo_id: qboId, qbo_name: (names.get(qboId) ?? "").slice(0, 120) };
    if (have) updates.push([have.id, value]);
    else creates.push({ organization: orgId, link: link.id, map_key: mapKey, role: q!.role, fund: q!.fundId, request_type: null, ...value });
  }
  if (creates.length) await getTypedDirectus().request(createItems("quickbooks_account_map" as any, creates as any, { fields: ["id"] } as any));
  for (const [id, value] of updates) await getTypedDirectus().request(updateItem("quickbooks_account_map" as any, id, value as any, { fields: ["id"] } as any));
  for (const id of removes) await getTypedDirectus().request(deleteItem("quickbooks_account_map" as any, id));
  await getTypedDirectus().request(updateItem("quickbooks_links" as any, link.id, { tracking } as any, { fields: ["id"] } as any));
  return { saved: creates.length + updates.length, removed: removes.length };
});
