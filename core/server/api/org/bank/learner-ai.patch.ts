/**
 * PATCH /api/org/bank/learner-ai `{ orgId, setting?, cap? }` — Setup › Bank
 * accounts: whether the assistant looks at payees the community has not
 * answered (docs/spec-bank-learner.md §8). Admins only. `setting` is off, ask
 * or auto; `cap` is the most credits a month it may use. Answers what is now saved.
 */
import { readItems, updateItem } from "@directus/sdk";
import { z } from "zod";
import { bankGate, bankOrgId } from "#core/server/utils/bank";
import { learnerAiCap, learnerAiSetting } from "#core/shared/bank/payee-classify";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    setting: z.enum(["off", "ask", "auto"]).optional(),
    cap: z.number().int("Use a whole number of credits.").min(0, "Use zero or more credits.").max(1_000_000, "That is more credits than we can hold.").optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const parsed = body.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const orgId = await bankOrgId(event, parsed.data.orgId);
  await bankGate(event, orgId, "canConnect", "Changing the payee assistant");
  const patch: Record<string, unknown> = {};
  if (parsed.data.setting !== undefined) patch.bank_learner_ai = parsed.data.setting;
  if (parsed.data.cap !== undefined) patch.bank_learner_ai_cap = parsed.data.cap;
  if (Object.keys(patch).length) await getTypedDirectus().request(updateItem("hoa_organizations" as never, orgId as never, patch as never, { fields: ["id"] } as never));
  const [org] = ((await getTypedDirectus().request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: ["bank_learner_ai", "bank_learner_ai_cap"] as never, limit: 1 }),
  )) ?? []) as any[];
  return { setting: learnerAiSetting(org?.bank_learner_ai), cap: learnerAiCap(org?.bank_learner_ai_cap) };
});
