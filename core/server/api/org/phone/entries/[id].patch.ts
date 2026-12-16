/**
 * PATCH /api/org/phone/entries/:id  { orgId|slug, key?, label?, target?, active? }
 * (docs/spec-phone-line.md §10.2, §10.4 "Entry keys")
 *
 * Admin, then `phone_line`. The id must be this community's choice (else 404).
 * Choosing a used key swaps the two choices' keys. Changing the target clears
 * the fields of the old kind. Answers `{ entries }`.
 */
import { updateItem } from "@directus/sdk";
import { requireAddon } from "#core/server/utils/addons";
import { requirePhoneAdmin } from "#core/server/utils/phone-line";
import { entryMemberSpec, loadPhoneState, parseEntryTarget, phoneError, phoneOrgId } from "#core/server/utils/phone-state";
import { renderLineVoice } from "#core/server/utils/phone-voice";
import { cleanLabel } from "#core/shared/phone/limits";
import { isMenuKey } from "#core/shared/phone/menu";

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const id = String(getRouterParam(event, "id") ?? "");
  const orgId = await phoneOrgId(body);
  const { rows } = await requirePhoneAdmin(event, orgId, {
    line: { collection: "phone_lines", filter: { organization: { _eq: orgId } }, fields: ["id", "state", "phone_number"], limit: 1 },
    entries: { collection: "phone_directory_entries", filter: { organization: { _eq: orgId } }, fields: ["id", "menu_key", "line"], limit: -1 },
    ...entryMemberSpec(orgId, body),
  } as any);
  await requireAddon(event, orgId, "phone_line");

  const line = rows.line?.[0] as { id: string; state: string; phone_number?: string | null } | undefined;
  const all = rows.entries as Array<{ id: string; menu_key: number }>;
  const entry = all.find((e) => e.id === id);
  if (!entry) throw phoneError(404, "Not found");
  if (!line || line.state === "released") throw phoneError(409, "Choose a number first.", "no_line");

  const patch: Record<string, unknown> = {};
  if (has(body, "label")) {
    const label = cleanLabel(body.label);
    if (!label) throw phoneError(400, "Give this choice a name, up to 40 characters.", "label");
    patch.label = label;
  }
  if (has(body, "key") && !isMenuKey(body.key)) throw phoneError(400, "Pick a key from 1 to 9.", "key");
  if (has(body, "target")) Object.assign(patch, parseEntryTarget(body.target, { lineNumber: line.phone_number ?? null, memberFound: ((rows as any).target_member?.length ?? 0) > 0 }));
  if (has(body, "active")) patch.active = body.active === true;

  const directus = getTypedDirectus();
  if (has(body, "key") && body.key !== entry.menu_key) {
    const other = all.find((e) => e.id !== id && e.menu_key === body.key);
    if (other) await directus.request((updateItem as any)("phone_directory_entries", other.id, { menu_key: entry.menu_key }));
    patch.menu_key = body.key;
  }
  if (Object.keys(patch).length) await directus.request((updateItem as any)("phone_directory_entries", id, patch));
  await renderLineVoice(orgId).catch((e: any) => console.error("[phone] voice render failed:", e?.message ?? e));
  return { entries: (await loadPhoneState(orgId)).entries };
});
