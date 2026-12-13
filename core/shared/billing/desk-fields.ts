/**
 * The Phase 4 `payment_schedules` fields (scripts/add-desk-fields.ts,
 * docs/spec-payments-desk.md §3.1), applied 2026-12-12. Every reader of a
 * schedule that splits names them.
 */
export const DESK_SCHEDULE_FIELDS = ["split_method", "co_owner_split", "schedule_group", "fund_share_bps"] as const;

/**
 * PB.9a's field (scripts/add-installment-fields.ts): a quarter's or a year's
 * dues billed as monthly installments. Named in a read only once it exists
 * (`liveFieldsOf` in the app; the billing worker asks Directus first).
 */
export const INSTALLMENT_SCHEDULE_FIELDS = ["bill_monthly"] as const;
