// POST /api/ops/communities/:id/feature-lock — lock a feature for a community,
// or unlock it. App Admin only (`features.write`).
//
// Body: key, locked (boolean), reason, requestId, confirmed.
//
// A lock means "not available to this community" and always reads as off, over
// the org admin's own switch (docs/spec-calm-shell.md Q1). It lives in
// `hoa_organizations.feature_locks` as { [key]: { reason, locked_at, by } }.
// This route is the only writer. Locking a parent (`ai`) locks its children
// through the resolver; no child entries are written.
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { ALL_MODULE_KEYS } from "#core/shared/features/module-keys";
import { beginOpsAction, runOpsAction } from "#core/server/utils/ops-actions";
import { loadFeatureLocks } from "#core/server/utils/features";

const schema = z.object({
  key: z.string().refine((k) => ALL_MODULE_KEYS.includes(k), "That is not a feature you can lock."),
  locked: z.boolean({ message: "Say whether to lock or unlock it." }),
});

export default defineEventHandler(async (event) => {
  const { actor, body } = await beginOpsAction(event, schema, "features.write");
  const id = getRouterParam(event, "id") ?? "";

  return runOpsAction({
    actor,
    action: body.locked ? "feature_lock" : "feature_unlock",
    targetId: `${id}:${body.key}`,
    body,
    perform: async () => {
      const org = await loadFeatureLocks(id);
      const before = org.locks;
      const next = { ...before };
      if (body.locked) {
        next[body.key] = { reason: body.reason, locked_at: new Date().toISOString(), by: actor.userId };
      } else {
        delete next[body.key];
      }
      if (body.locked ? !!before[body.key] && before[body.key]!.reason === body.reason : !before[body.key]) {
        return { result: { key: body.key, locked: body.locked }, unchanged: true as const };
      }
      await getTypedDirectus().request(
        updateItem("hoa_organizations", id, { feature_locks: Object.keys(next).length ? next : null } as any)
      );
      return {
        result: { key: body.key, locked: body.locked },
        audit: {
          summary: body.locked
            ? `Locked ${body.key} for ${org.name}: ${body.reason}`
            : `Unlocked ${body.key} for ${org.name}.`,
          organization: id,
          organizationName: org.name,
          before: { feature_locks: before[body.key] ?? null },
          after: { feature_locks: next[body.key] ?? null },
        },
      };
    },
  });
});
