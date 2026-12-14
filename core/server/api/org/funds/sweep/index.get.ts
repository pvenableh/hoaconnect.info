/**
 * GET /api/org/funds/sweep?orgId= (docs/spec-fund-routing.md §6): what to move
 * between the community's own bank accounts so each restricted fund's money is
 * in its fund's account, with the payments behind each number. The books view
 * (an admin or a board seat): the list names payers. Owners never. Nothing is
 * written.
 */
import { readSweepState, sweepItemOut } from "#core/server/utils/fund-sweep";

export default defineEventHandler(async (event) => {
  const orgId = await requireMoneyRead(event, String(getQuery(event).orgId ?? ""));
  await requireAnyModule(event, orgId, ["payments", "funds"]);
  const state = (await fundsOnFor(event, orgId)) ? await readSweepState(orgId) : null;
  return {
    routing: state?.routing ?? "sweep",
    canMove: await canEnterMoney(event, orgId),
    demo: await isDemoOrg(orgId),
    items: state ? state.items.map((i) => sweepItemOut(state, i)) : [],
  };
});
