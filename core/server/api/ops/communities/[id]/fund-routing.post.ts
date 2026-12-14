// POST /api/ops/communities/:id/fund-routing — pay each fund to its own bank
// account (routed payouts), or go back to one payout account (the guided
// sweep). App Admin only (`billing.write`), like the test-mode switch: the
// only writer of `hoa_organizations.fund_routing` and `fund_routing_from`
// (docs/spec-fund-routing.md §5, D-177).
//
// Body: mode ('routed' | 'sweep'), reason, requestId, confirmed.
//
// To routed: refused while an active fund has no account to go to, or goes to
// one that is not `active` (pending, failing), or there is no default
// account (`routingOnRefusal`, which reads `planRoutes`' own unmapped list).
// Then the Express account's payout schedule is set to manual (Stripe stops
// its automatic payouts; the daily job sends one per account), and
// `fund_routing_from` is stamped now: money before it left by Stripe's
// automatic payouts.
// To sweep: refused while routed payouts still owe any account money that is
// available now (the last run pays it first); then the schedule goes back to
// daily automatic.
// Live mode is refused unless FUND_ROUTING_LIVE=1 (Peter's stop).
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { beginOpsAction, runOpsAction } from "#core/server/utils/ops-actions";
import { isStripeLiveMode } from "#core/server/utils/stripe";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { routingOffRefusal, routingOnRefusal, type SwitchRefusal } from "#core/shared/funds/payout-accounts";

const schema = z.object({ mode: z.enum(["routed", "sweep"], { message: "Pick routed or sweep." }) });

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? String((v as any).id ?? "") || null : String(v));
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

function refusalMessage(r: SwitchRefusal, nameOf: (id: string) => string): string {
  switch (r.code) {
    case "no_connect_account":
      return "This community has no Stripe account yet.";
    case "live_mode":
      return "Routed payouts are test mode only until FUND_ROUTING_LIVE=1 is set.";
    case "no_default_account":
      return "The community has no default payout account in use.";
    case "unmapped_fund":
      return `Give each fund an account first: ${r.fundIds.map(nameOf).join(", ")} has none.`;
    case "account_not_active":
      return `These funds go to an account that isn't in use yet: ${r.fundIds.map(nameOf).join(", ")}.`;
    case "still_owed":
      return `Routed payouts still owe ${dollars(r.cents)}. Run today's payouts first.`;
  }
}

export default defineEventHandler(async (event) => {
  const { actor, body } = await beginOpsAction(event, schema);
  const id = getRouterParam(event, "id") ?? "";

  return runOpsAction<{ mode: "routed" | "sweep"; from?: string | null }>({
    actor,
    action: body.mode === "routed" ? "fund_routing_on" : "fund_routing_off",
    targetId: id,
    body,
    perform: async (idempotencyKey) => {
      const ctx = await readPayoutContext(id);
      const org = ctx.org;
      const name = org.name || org.id;
      const current = org.fund_routing === "routed" ? "routed" : "sweep";
      if (current === body.mode) return { result: { mode: body.mode, from: org.fund_routing_from ?? null }, unchanged: true as const };

      const refuse = (r: SwitchRefusal) => {
        throw createError({ statusCode: 409, message: refusalMessage(r, (fid) => ctx.funds.find((f) => f.id === fid)?.name ?? fid), data: { reason: r.code, ...r } });
      };
      if (!org.stripe_connect_account_id) refuse({ code: "no_connect_account" });
      if (modeOfOrg(org, isStripeLiveMode()) === "live" && process.env.FUND_ROUTING_LIVE !== "1") refuse({ code: "live_mode" });

      if (body.mode === "routed") {
        const operatingFundId = operatingFundOf(ctx.funds as FundRow[]);
        if (!operatingFundId) refuse({ code: "unmapped_fund", fundIds: [] });
        const r = routingOnRefusal({
          operatingFundId: operatingFundId!,
          funds: ctx.funds.map((f) => ({ id: String(f.id), kind: f.kind, status: f.status, payoutAccountId: idOf(f.payout_account) })),
          accounts: ctx.accounts.map((a) => ({ id: String(a.id), isDefault: a.is_default === true, status: a.status ?? "pending" })),
        });
        if (r) refuse(r);
      } else {
        const r = routingOffRefusal(ctx.input);
        if (r) refuse(r);
      }

      const { stripe } = await getStripeFor(id);
      const interval = body.mode === "routed" ? "manual" : "daily";
      await stripe.accounts.update(org.stripe_connect_account_id, { settings: { payouts: { schedule: { interval } } } } as any, { idempotencyKey });

      const from = body.mode === "routed" ? new Date().toISOString() : (org.fund_routing_from ?? null);
      await getTypedDirectus().request(
        updateItem("hoa_organizations" as never, id as never, (body.mode === "routed" ? { fund_routing: "routed", fund_routing_from: from } : { fund_routing: "sweep" }) as never)
      );
      return {
        result: { mode: body.mode, from },
        audit: {
          summary:
            body.mode === "routed"
              ? `Turned on routed payouts for ${name}: each fund's money goes to its own bank account; Stripe's payout schedule is manual.`
              : `Turned off routed payouts for ${name}: Stripe pays everything to the default account daily again.`,
          organization: id,
          organizationName: name,
          before: { fund_routing: current, fund_routing_from: org.fund_routing_from ?? null, payout_schedule: current === "routed" ? "manual" : "daily" },
          after: { fund_routing: body.mode, fund_routing_from: from, payout_schedule: interval },
        },
      };
    },
  });
});
