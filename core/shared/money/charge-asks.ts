/**
 * Whether property managers with the Projects grant may ask to Move or Waive an
 * owner charge (plan-payments-easy Decided 13, amended). Per community, off
 * unless set; kept as one key in `hoa_organizations.modules`, beside the finance
 * level. The board approves every ask either way.
 */
export const MANAGER_CHARGE_ASKS_KEY = "managers_may_ask_charges";

export function managersMayAskCharges(modules: unknown): boolean {
  return !!modules && typeof modules === "object" && (modules as Record<string, unknown>)[MANAGER_CHARGE_ASKS_KEY] === true;
}
