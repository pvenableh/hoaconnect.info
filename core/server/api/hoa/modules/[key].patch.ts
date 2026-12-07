// PATCH /api/hoa/modules/:key — { orgId, enabled }. An org admin switches ONE
// feature on or off (docs/spec-calm-shell.md Q10): the server merges that single
// key into `modules` and answers with the full map, so two quick toggles cannot
// overwrite each other. Saves for one org run one at a time on this server
// (`saveQueue`): the merge reads `modules` then writes it, so two requests in
// flight together would otherwise each write a map missing the other's key.
//
// Refused: a key that is not a toggleable feature (the finance level has its own
// route), and a key the operator has locked, or whose parent is locked (403,
// with the reason: the admin may read it). A body carrying anything but
// `orgId` and `enabled` (a `feature_locks`, a whole `modules` map) is refused.
//
// Q8: switching `ai` or `ai_notices` off expires that community's pending AI
// proposals once, so none sit unseen and reappear weeks old on switch-back.
import { updateItem, updateItems } from "@directus/sdk";
import { z } from "zod";
import { ALL_MODULE_KEYS } from "#core/shared/features/module-keys";
import { AUTO_EXPIRED_PREFIX } from "#core/shared/ai/actions";
import { featureState } from "#core/shared/features/feature-state";
import { loadFeatureOrg } from "#core/server/utils/features";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    enabled: z.boolean({ message: "Say whether the feature is on." }),
  })
  .strict();

// One chain per org: each save waits for the one before it to finish.
const saveQueue = new Map<string, Promise<unknown>>();
function inOrgQueue<T>(orgId: string, run: () => Promise<T>): Promise<T> {
  const prev = saveQueue.get(orgId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(run);
  const tail = next.catch(() => undefined);
  saveQueue.set(orgId, tail);
  tail.then(() => {
    if (saveQueue.get(orgId) === tail) saveQueue.delete(orgId);
  });
  return next;
}

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, enabled } = parsed.data;
  const key = String(getRouterParam(event, "key") || "");
  if (!ALL_MODULE_KEYS.includes(key)) throw createError({ statusCode: 400, message: "That is not a feature you can switch." });

  await requireAdminAccess(event, orgId);

  return inOrgQueue(orgId, async () => {
    const org = await loadFeatureOrg(orgId);
    const state = featureState(org, key);
    if (state.state === "locked") {
      throw createError({
        statusCode: 403,
        statusMessage: "Feature locked",
        data: { feature: key, state: "locked", reason: state.reason, ...(state.via ? { via: state.via } : {}) },
      });
    }

    const stored = org.modules && typeof org.modules === "object" ? (org.modules as Record<string, unknown>) : {};
    const modules = { ...stored, [key]: enabled };
    const changed = stored[key] !== enabled;
    if (changed) {
      const directus = getTypedDirectus();
      await directus.request(updateItem("hoa_organizations", orgId, { modules } as any));
      if (!enabled && (key === "ai" || key === "ai_notices")) {
        await directus
          .request(
            updateItems(
              "ai_actions",
              { filter: { _and: [{ organization: { _eq: orgId } }, { status: { _eq: "pending" } }] } } as any,
              { status: "rejected", error_message: `${AUTO_EXPIRED_PREFIX} (feature switched off)`, result: { expired: true } } as any
            )
          )
          .catch((e: any) => console.error("[hoa/modules] expiring pending proposals failed:", e?.message));
      }
    }
    return { modules, changed };
  });
});
