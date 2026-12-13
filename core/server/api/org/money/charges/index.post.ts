/**
 * POST /api/org/money/charges — one charge to one member, in a fund
 * (docs/spec-funds.md §4, Q7). Admins only, as they have always created
 * charges, except `collection_cost`, which the Treasurer may add too
 * (money:bill, desk spec §19.5). Written with the app's token so the fund is
 * checked on the server.
 *
 * Body: { orgId, charge: { member, request_type, title, amount, due_date?,
 * description?, fund?, unit? } }. The member must be the community's. `fund` is an
 * open fund of the community (400 for a closed one, or one that is not the
 * community's); none lands in Operating. A late fee always lands in Operating
 * (Q4), whatever fund the form sent. `collection_cost` is collection costs
 * and attorney's fees (desk spec §19.5): no late fee, no interest, never in
 * dues-only autopay. Schedules stay on the SDK in Phase 1; the
 * billing worker refuses a closed fund for what they generate.
 *
 * `unit` is the home the charge is for (spec-payments-desk §17.2): required
 * when the member has ever owned one (400), and one they are or were linked to
 * (422).
 */
import { readItems } from "@directus/sdk";
import { z } from "zod";
import { requireNoAccountingLead } from "#core/server/utils/quickbooks";
import { everOwned, memberUnitIds, type UnitLink } from "#core/shared/money/unit-money";
import { notifyChargesPosted } from "#core/server/utils/payment-notify";

const text = (max: number) => z.string().trim().max(max).nullable().optional();
const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    charge: z
      .object({
        member: z.string().uuid("Pick a member."),
        request_type: z.enum(["monthly_dues", "assessment", "late_fee", "collection_cost", "other"], { message: "Pick a type." }),
        title: z.string().trim().min(1, "Give the charge a title.").max(255),
        amount: z.number({ message: "Use a number." }).finite().positive("Use an amount over zero.").max(100_000_000),
        due_date: z.string().date("Choose a valid due date.").nullable().optional(),
        description: text(2000),
        fund: z.string().uuid("That isn't a valid id.").nullable().optional(),
        unit: z.string().uuid("That isn't a valid id.").nullable().optional(),
      })
      .strict(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, charge } = parsed.data;

  const who = charge.request_type === "collection_cost" ? await requireMoneyBill(event, orgId) : await requireAdminAccess(event, orgId);
  await requireModule(event, orgId, "payments");

  await requireNoAccountingLead(orgId); // QuickBooks leads: spec-quickbooks.md Q6, 409 quickbooks_leads

  const members = ((await getTypedDirectus().request(
    readItems("hoa_members" as never, { filter: { id: { _eq: charge.member }, organization: { _eq: orgId } } as never, fields: ["id", "first_name", "last_name"] as never, limit: 1 })
  )) ?? []) as any[];
  if (!members.length) throw createError({ statusCode: 400, message: "That member isn't in this community." });

  const links = ((await getTypedDirectus().request(
    readItems("hoa_member_units" as never, { filter: { member_id: { _eq: charge.member } } as never, fields: ["member_id", "unit_id", "member_type"] as never, limit: -1 })
  )) ?? []) as UnitLink[];
  const unit = charge.unit ?? null;
  if (!unit && everOwned(links, charge.member)) throw createError({ statusCode: 400, message: "Pick the home." });
  if (unit && !memberUnitIds(links, charge.member).includes(unit)) {
    const [home] = ((await getTypedDirectus().request(
      readItems("hoa_units" as never, { filter: { id: { _eq: unit }, organization: { _eq: orgId } } as never, fields: ["unit_number"] as never, limit: 1 })
    )) ?? []) as any[];
    const name = [members[0].first_name, members[0].last_name].filter(Boolean).join(" ") || "That member";
    throw createError({ statusCode: 422, message: `${name} is not an owner of ${home?.unit_number ? `Unit ${home.unit_number}` : "that home"}.` });
  }

  // Collection costs land in Operating by default (desk spec §19.5); a fund the form picks still stands.
  const fund = await resolveFund(orgId, charge.request_type === "late_fee" ? null : charge.fund, undefined, await fundsOnFor(event, orgId));

  const row = await createAs(
    "payment_requests",
    {
      organization: orgId,
      member: charge.member,
      unit,
      request_type: charge.request_type,
      title: charge.title,
      amount: charge.amount,
      amount_paid: 0,
      amount_remaining: charge.amount,
      due_date: charge.due_date || null,
      description: charge.description || null,
      status: "active",
      source: "manual",
      fund: fund.id,
    },
    who.userId
  );
  // The owner hears of the new bill (spec-payments-owner §6.3). Never fails the create.
  await notifyChargesPosted(getTypedDirectus() as never, { organizationId: orgId, charges: [row as never] });
  return numericMoney([row as object], ["amount", "amount_paid", "amount_remaining"])[0];
});
