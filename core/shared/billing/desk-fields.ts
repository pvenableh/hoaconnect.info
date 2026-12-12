/**
 * The Phase 4 fields (scripts/add-desk-fields.ts, docs/spec-payments-desk.md
 * §3.1). Until the schema is applied on an instance, Directus refuses a read
 * or write that names one, so every such read and write asks here first
 * (DESK_FIELDS=1). The first package after the apply removes the gate, as 1.9
 * did for the payment fee fields. Reads the process environment only, so the
 * billing worker uses it too.
 */
export const deskFieldsOn = (): boolean => process.env.DESK_FIELDS === "1";

/** `payment_schedules` fields a reader adds once the gate is on. */
export const DESK_SCHEDULE_FIELDS = ["split_method", "co_owner_split", "schedule_group", "fund_share_bps"] as const;
