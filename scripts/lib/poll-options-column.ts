/**
 * Whether the JSON `options` column on hoa_polls can go (docs/spec-decisions.md,
 * "Build order", step 6). Nothing reads it any more: every decision's options
 * are `hoa_poll_options` rows. It may be dropped only when every poll has at
 * least one row, or a poll would lose its options with the column.
 *
 * Pure: no Directus.
 */

export interface ColumnDropPlan {
  /** Polls with no option row: the drop is refused while any are left. */
  blocked: Array<{ id: string; title: string }>;
  polls: number;
  optionRows: number;
}

export function planOptionsColumnDrop(
  polls: readonly { id: string; title?: string | null }[],
  optionRows: readonly { poll: string | { id: string } | null }[]
): ColumnDropPlan {
  const withRows = new Set(optionRows.map((r) => (typeof r.poll === "string" ? r.poll : r.poll?.id)).filter(Boolean));
  return {
    blocked: polls.filter((p) => !withRows.has(p.id)).map((p) => ({ id: p.id, title: p.title ?? "" })),
    polls: polls.length,
    optionRows: optionRows.length,
  };
}
