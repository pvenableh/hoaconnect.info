/**
 * POST /api/org/receivables/deposits — open a deposit
 * (docs/spec-receivables.md §3, Decided 1).
 *
 * Body `{ orgId, reference?, notes? }`. The deposit starts `open` with no
 * bank total; payments are recorded into it (payments/record `depositId`) and
 * it is closed with PATCH receivables/deposits/[id]. Who: `canRecord` (an
 * admin, a board seat with money:enter, a manager with `billing`), decided
 * before the module check.
 *
 * Behind RECEIVABLES_FIELDS=1 like the payment route's deposit: before the
 * schema is applied this answers 409 once the caller is known.
 */
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { createAs } from "#core/server/utils/create-as";

const REFERENCE_MAX = 80;
const NOTES_MAX = 1000;

const bad = (message: string) => createError({ statusCode: 400, message });

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = (await readBody(event)) ?? {};
  const orgId = String(body.orgId ?? "").trim();
  if (!orgId) throw bad("orgId is required");

  const read = await readItemsBatch(receivablesSpecs(orgId));
  const { access } = await receivablesViewer(event, orgId, read);
  if (!access.canRecord) throw createError({ statusCode: 403, message: "Board, admin or billing access required to open a deposit" });
  if (!receivablesFieldsOn()) throw createError({ statusCode: 409, message: "Deposits are not available yet in this community." });

  for (const k of ["reference", "notes"]) if (body[k] != null && typeof body[k] !== "string") throw bad(`${k} must be text`);
  const reference = typeof body.reference === "string" ? body.reference.trim() : "";
  if (reference.length > REFERENCE_MAX) throw bad(`reference must be at most ${REFERENCE_MAX} characters`);
  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, NOTES_MAX) : "";

  const userId = String(session?.user?.id ?? "") || null;
  const created = await createAs<{ id?: string }>(
    "payment_deposits",
    { organization: orgId, status: "open", reference: reference || null, notes: notes || null, opened_by: userId },
    userId,
    { client: getTypedDirectus() },
  );
  return { deposit: { id: String(created?.id ?? ""), status: "open", reference: reference || null, notes: notes || null } };
});
