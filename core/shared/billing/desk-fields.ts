/**
 * The Phase 4 `payment_schedules` fields (scripts/add-desk-fields.ts,
 * docs/spec-payments-desk.md §3.1), applied 2026-12-12. Every reader of a
 * schedule that splits names them.
 */
export const DESK_SCHEDULE_FIELDS = ["split_method", "co_owner_split", "schedule_group", "fund_share_bps"] as const;
