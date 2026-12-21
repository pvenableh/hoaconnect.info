/**
 * PATCH /api/org/settings/governing-law — { orgId, state, kind, turnedOver? }
 * (docs/spec-fund-routing.md §3.1, §3.3). Admin only; the demo is read only.
 * Not money, so no accounting-lead guard and no module gate. One call writes
 * the law and the fields the community would otherwise be asked for twice:
 * `governing_law`, `governing_law_detail`, `state`, `regime` and, when empty or
 * written by the picker before, `governing_statute`; Chapter 718 and 720 also set
 * `allocation_order` to interest first. A change writes one audit
 * line; choosing what is already set writes nothing.
 *
 * { orgId, suggestionSeen: law } instead records that the late fees card has
 * shown that law's preset suggestion, so it is offered once (§3.2, D-178). It
 * applies nothing.
 */
import { readItems, updateItem } from "@directus/sdk";
import { z } from "zod";
import { buildGoverningLawChangedEntry } from "#core/shared/ledger/entries";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import {
  GOVERNING_LAWS,
  lawLabel,
  lawTurnsOn,
  pickerToFields,
  presetSuggestedFor,
  rulesLawOf,
  statuteUpdate,
  type GoverningLaw,
} from "#core/shared/law/governing-law";

const orgId = z.string().min(1, "orgId is required");
const picker = z
  .object({
    orgId,
    state: z.string({ message: "Pick a state." }),
    kind: z.string({ message: "Pick a kind of association." }),
    turnedOver: z.boolean().nullable().optional(),
  })
  .strict();
const seen = z.object({ orgId, suggestionSeen: z.enum(GOVERNING_LAWS as [GoverningLaw, ...GoverningLaw[]]) }).strict();

const REFUSALS = { unknown_state: "Pick a state from the list.", unknown_kind: "Pick a kind of association." } as const;

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const raw = (await readBody(event).catch(() => null)) as Record<string, unknown> | null;
  const markingSeen = !!raw && "suggestionSeen" in raw;
  const parsed = (markingSeen ? seen : picker).safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const body = parsed.data;

  await requireAdminAccess(event, body.orgId);

  const directus = getTypedDirectus();
  const [org] = ((await directus.request(
    readItems("hoa_organizations" as never, {
      filter: { id: { _eq: body.orgId } } as never,
      fields: ["name", "is_demo", "state", "regime", "governing_statute", ...liveFieldsOf("hoa_organizations", ["governing_law", "governing_law_detail"])] as never,
      limit: 1,
    })
  )) ?? []) as any[];
  if (!org) throw createError({ statusCode: 404, message: "Community not found." });
  if (org.is_demo) throw createError({ statusCode: 403, message: "The demo community's settings can't be changed." });

  const detail = (org.governing_law_detail && typeof org.governing_law_detail === "object" ? org.governing_law_detail : {}) as Record<string, unknown>;
  const save = (patch: Record<string, unknown>) =>
    directus.request(updateItem("hoa_organizations" as never, body.orgId as never, patch as never, { fields: ["id"] } as never));
  const answer = (row: Record<string, any>) => ({
    state: row.state ?? null,
    regime: row.regime ?? null,
    governing_statute: row.governing_statute ?? null,
    governing_law: row.governing_law ?? null,
    governing_law_detail: row.governing_law_detail ?? null,
  });

  if ("suggestionSeen" in body) {
    const law = body.suggestionSeen;
    const shown = presetSuggestedFor(detail);
    if (law !== rulesLawOf(org) || !lawTurnsOn(law).lateFeePreset || shown.includes(law)) return answer(org);
    const next = { ...detail, preset_suggested: [...shown, law] };
    await save({ governing_law_detail: next });
    return answer({ ...org, governing_law_detail: next });
  }

  // The union is told apart by `suggestionSeen`, handled above.
  const { state, kind, turnedOver: answered } = body as z.infer<typeof picker>;
  const result = pickerToFields({ state: state!, kind: kind!, turnedOver: answered });
  if (result.ok === false) throw createError({ statusCode: 422, message: REFUSALS[result.reason], data: { reason: result.reason } });
  const { fields } = result;
  const before = rulesLawOf(org);

  // An unanswered turnover question keeps the earlier answer for the same law.
  const turnedOver = fields.governing_law_detail.turned_over ?? (before === fields.governing_law ? detail.turned_over : undefined);
  const shown = presetSuggestedFor(detail);
  const statute = statuteUpdate(org.governing_statute, fields.governing_statute);
  const unchanged =
    before === fields.governing_law &&
    org.state === fields.state &&
    org.regime === fields.regime &&
    turnedOver === detail.turned_over &&
    !statute.write;
  if (unchanged) return answer(org);

  const patch = {
    state: fields.state,
    regime: fields.regime,
    governing_law: fields.governing_law,
    // Florida fixes the order a payment is applied in (docs/spec-payment-options.md §5), once PAYMENT_OPTIONS is on.
    ...(paymentOptionsOn() && (fields.governing_law === "fl_718" || fields.governing_law === "fl_720") ? { allocation_order: "interest_first" } : {}),
    governing_law_detail: {
      ...(typeof turnedOver === "boolean" ? { turned_over: turnedOver } : {}),
      ...(shown.length ? { preset_suggested: shown } : {}),
      set_at: new Date().toISOString(),
      set_by: String((session.user as Record<string, any> | undefined)?.id ?? ""),
    },
    ...(statute.write ? { governing_statute: statute.value } : {}),
  };
  await save(patch);
  const after = { ...org, ...patch };

  const from = lawLabel(before, org);
  const to = lawLabel(fields.governing_law, after);
  try {
    await writeAuditEntry(
      buildGoverningLawChangedEntry({
        organizationId: body.orgId,
        organizationName: org.name ?? null,
        from,
        to,
        values: { governing_law: fields.governing_law, state: fields.state, regime: fields.regime, turned_over: turnedOver ?? null },
        actor: await ledgerActorFor(body.orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
      })
    );
  } catch (e) {
    console.error("[governing-law] ledger write failed:", e);
  }
  return answer(after);
});
