/**
 * PATCH /api/user/app-prefs
 *
 * Merge a change into the signed-in user's workspace preferences
 * (`directus_users.app_prefs`). Body: `{ assistant?: { warmth?: "direct" | "plain" | "warm", depth?: "short" | "full" }, tint?: { on?, swatch? }, adapt?, dock?: { names? }, attention?: { home?, hubs?, prompts? }, shell?: { rail?, list? },
 * home?: { hinted?: true, ambient?: "waves" | "orbs" | "off", orgId?, tiles? },
 * guides?: { off?: string[], reset?: true }, timeZone?: string | null, language?: "en" | "es" | "fr" | "de" | null }`.
 *
 * `timeZone` merges into app_prefs like any other key (null clears it: the
 * community's zone again). `language` is not app_prefs: it is Directus's own
 * `directus_users.language`, written in Directus's code (`es-ES`) in the same
 * update (core/shared/user-locale.ts). A language outside the four is dropped.
 *
 * ⚠️ Writes the SESSION's user and nothing else. The body is reduced to the
 * known keys (sanitizeAppPrefs) before it goes anywhere near the row, so
 * an `id`, `role`, `email` or any other field in it is dropped, not written —
 * the admin token below would otherwise write whatever it was handed.
 *
 * The home layout (docs/plan-home-hybrid.md (d)) is written per community:
 * `home.orgId` must be a community the caller holds a live membership in
 * (403 otherwise), `home.tiles` is kept to the tiles the caller's hats there
 * may pick (unknown keys dropped, at most six), and the server stamps the hats
 * and the time. Only that community's entry is replaced. A body cannot write
 * `home.orgs` directly.
 */

import { readUser, updateUser } from "@directus/sdk";
import { isHomeAmbient, mergeAppPrefs, sanitizeAppPrefs, type AppPrefs } from "#core/shared/nav/app-prefs";
import { homeRoles } from "#core/shared/home/roles";
import { cleanTiles, tilesFor } from "#core/shared/home/tiles";
import { fromDirectusLanguage, isUserLanguage, toDirectusLanguage } from "#core/shared/user-locale";
import { withKeyedLock } from "#core/server/utils/keyed-lock";

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export default defineEventHandler(async (event) => {
  const session = await getUserSession(event);
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) {
    throw createError({ statusCode: 401, statusMessage: "Not authenticated" });
  }

  const body = await readBody(event);
  const { home: _ignored, ...patch } = sanitizeAppPrefs(body) as AppPrefs;
  const rawHome = isRecord(body) && isRecord(body.home) ? body.home : null;
  const home: NonNullable<AppPrefs["home"]> = {};
  if (rawHome?.hinted === true) home.hinted = true;
  if (isHomeAmbient(rawHome?.ambient)) home.ambient = rawHome.ambient;

  if (rawHome && typeof rawHome.orgId === "string" && Array.isArray(rawHome.tiles)) {
    const orgId = rawHome.orgId;
    const { context, allowed } = await getRoleContextWith(event, orgId, {});
    if (!allowed) throw createError({ statusCode: 403, statusMessage: "Not a member of this community" });
    const roles = homeRoles(context);
    // The hats' whole catalog: a tile locked by a module or plan today is still the
    // person's choice, hidden on read until it unlocks (merge rule 2).
    const offer = tilesFor(roles);
    home.orgs = { [orgId]: { tiles: cleanTiles(rawHome.tiles, new Set(offer.catalog.map((c) => c.def.key))), roles, at: new Date().toISOString() } };
  }
  if (Object.keys(home).length) (patch as AppPrefs).home = home;

  // undefined: leave the language alone; null: clear it; else Directus's code.
  const rawLanguage = isRecord(body) ? body.language : undefined;
  const language = rawLanguage === null ? null : isUserLanguage(rawLanguage) ? toDirectusLanguage(rawLanguage) : undefined;

  if (!patch.tint && patch.adapt === undefined && !patch.dock && !patch.attention && !patch.shell && !patch.assistant && !(patch as AppPrefs).home && patch.timeZone === undefined && !patch.guides && language === undefined) {
    throw createError({ statusCode: 400, statusMessage: "Nothing to update" });
  }

  const admin = getTypedDirectus();
  // One save at a time per person: two overlapping saves each read the row
  // before the other wrote it, and the later write dropped the earlier key.
  return withKeyedLock(`app-prefs:${userId}`, async () => {
    let current: unknown;
    let storedLanguage: unknown;
    try {
      const row = (await admin.request(readUser(userId, { fields: ["app_prefs", "language"] } as any))) as {
        app_prefs?: unknown;
        language?: unknown;
      } | null;
      current = row?.app_prefs;
      storedLanguage = row?.language;
    } catch {
      // The field is not provisioned yet: say so, rather than writing a field
      // Directus would reject. The client keeps its local copy.
      throw createError({ statusCode: 503, statusMessage: "App preferences are not available yet" });
    }

    const prefs = mergeAppPrefs(current, patch);
    const update: Record<string, any> = { app_prefs: prefs };
    if (language !== undefined) update.language = language;
    await admin.request(updateUser(userId, update));
    return { ok: true, prefs, language: fromDirectusLanguage(language !== undefined ? language : storedLanguage) };
  });
});
