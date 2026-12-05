/**
 * The sample bank's ids, per community (docs/spec-bank-accounts.md §2).
 *
 * `bank_accounts.external_id` and `bank_transactions.external_id` are unique
 * across the whole instance, and the demo adapter
 * (core/server/connections/demo.ts) serves the same fixed ids to every
 * community. So the sync stores a demo connection's ids under the community,
 * and the demo seed (core/shared/demo/bank.ts) plans them the same way:
 * without it a second community connecting the sample bank would collide with
 * the first (or with the seeded demo) and its first sync would fail.
 *
 * No imports: the demo seed runs under tsx, which does not resolve `#core/…`.
 */
export const demoBankExternalId = (orgId: string, id: string): string => `${orgId}:${id}`;
