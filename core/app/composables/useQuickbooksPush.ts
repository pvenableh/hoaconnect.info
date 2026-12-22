/** QuickBooks is frozen (docs/plan-fund-ledger.md §3.4): its setups and wording show only while QUICKBOOKS_PUSH=1. */
export function useQuickbooksPush(): boolean {
  return useRuntimeConfig().public.quickbooksPush === true;
}
