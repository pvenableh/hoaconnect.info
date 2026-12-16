/**
 * POST /api/org/phone/entries  { orgId|slug, key?, label, target, active? }
 * (docs/spec-phone-line.md §10.2, §10.3, §10.4 "Entry keys")
 *
 * Admin, then `phone_line`. `key` left out takes the lowest free one. A key
 * already in use moves that choice to the lowest free key; with all nine taken
 * it is 409 `menu_full`. Answers `{ entries }`.
 */
import { createItem, updateItem } from "@directus/sdk";
import { requireAddon } from "#core/server/utils/addons";
import { requirePhoneAdmin } from "#core/server/utils/phone-line";
import { entryMemberSpec, loadPhoneState, parseEntryTarget, phoneError, phoneOrgId } from "#core/server/utils/phone-state";
import { renderLineVoice } from "#core/server/utils/phone-voice";
import { cleanLabel } from "#core/shared/phone/limits";
import { isMenuKey, lowestFreeKey } from "#core/shared/phone/menu";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await phoneOrgId(body);
  const { rows } = await requirePhoneAdmin(event, orgId, {
    line: { collection: "phone_lines", filter: { organization: { _eq: orgId } }, fields: ["id", "state", "phone_number"], limit: 1 },
    entries: { collection: "phone_directory_entries", filter: { organization: { _eq: orgId } }, fields: ["id", "menu_key", "line"], limit: -1 },
    ...entryMemberSpec(orgId, body),
  } as any);
  await requireAddon(event, orgId, "phone_line");

  const line = rows.line?.[0] as { id: string; state: string; phone_number?: string | null } | undefined;
  if (!line || line.state === "released") throw phoneError(409, "Choose a number first.", "no_line");

  const label = cleanLabel(body.label);
  if (!label) throw phoneError(400, "Give this choice a name, up to 40 characters.", "label");
  const hasKey = body.key !== undefined && body.key !== null;
  if (hasKey && !isMenuKey(body.key)) throw phoneError(400, "Pick a key from 1 to 9.", "key");
  const target = parseEntryTarget(body.target, { lineNumber: line.phone_number ?? null, memberFound: ((rows as any).target_member?.length ?? 0) > 0 });

  const mine = (rows.entries as Array<{ id: string; menu_key: number; line?: unknown }>).filter((e) => String((e.line as any)?.id ?? e.line ?? line.id) === line.id);
  const used = mine.map((e) => e.menu_key);
  const free = lowestFreeKey(used);
  if (free === null) throw phoneError(409, "All nine keys are in use.", "menu_full");
  const key = hasKey ? (body.key as number) : free;

  const directus = getTypedDirectus();
  const holder = mine.find((e) => e.menu_key === key);
  if (holder) await directus.request((updateItem as any)("phone_directory_entries", holder.id, { menu_key: free }));
  await directus.request(
    (createItem as any)("phone_directory_entries", { organization: orgId, line: line.id, menu_key: key, label, active: body.active !== false, ...target })
  );
  await renderLineVoice(orgId).catch((e: any) => console.error("[phone] voice render failed:", e?.message ?? e));
  return { entries: (await loadPhoneState(orgId)).entries };
});
