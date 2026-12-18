/**
 * AI settings fields only the app's token reads or writes
 * (docs/plan-ai-access.md §3.1, §2.20; the bank learner's assistant setting,
 * docs/spec-bank-learner.md §9). `add-ai-access-fields.ts` and
 * `add-ai-activity.ts` took them out of every role when they were added;
 * scripts/setup-directus-permissions.ts reads this list so a full re-run does
 * not hand them back through a `["*"]` row.
 *
 * The one exception: the HOA Admin policy reads `ai_improve_opt_in`, because
 * the settings page reads the community row with the user's token (P8).
 *
 * Pure: no Directus.
 */
export const AI_TOKEN_ONLY_FIELDS: Readonly<Record<string, readonly string[]>> = {
  // bank_learner_ai, bank_learner_ai_cap: the payee assistant's setting (docs/spec-bank-learner.md §9), by route only.
  hoa_organizations: ["ai_access", "ai_improve_opt_in", "bank_learner_ai", "bank_learner_ai_cap"],
  hoa_members: ["ai_access"],
};

/** The AI fields one role's rule on `collection` must not name. */
export function aiShutFields(collection: string, roleName: string, action: string): string[] {
  const fields = AI_TOKEN_ONLY_FIELDS[collection];
  if (!fields || !["create", "read", "update", "share"].includes(action)) return [];
  if (roleName === "HOA Admin" && action === "read") return fields.filter((f) => f !== "ai_improve_opt_in");
  return [...fields];
}
