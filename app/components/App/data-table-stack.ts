/**
 * Stacked rows for AppDataTable: each record is two lines instead of one cell
 * per column. Line one is the primary column (left) and, optionally, one more
 * (right, a status). Line two is the meta columns, in order, as inline items.
 *
 * Plain TypeScript so the resolution is table-tested; the component only draws
 * what this returns. A stack that names no real primary column is no stack, so
 * a typo in a page falls back to the plain table instead of an empty one.
 */
/** Superseded on phones by `DataTablePhone` (W5.3); still read until wave 6. */
export interface DataTableStack {
  /** The column drawn on the first line, left. */
  primary: string;
  /** The column drawn on the first line, right (a status chip). */
  end?: string;
  /** The columns drawn on the second line, in this order. */
  meta: string[];
  /** Meta columns drawn without their label: a holder chip says what it is. */
  bare?: string[];
}

export interface StackedView<C extends { key: string }> {
  primary: C;
  end: C | null;
  meta: C[];
  bare: Set<string>;
}

export function resolveStack<C extends { key: string }>(
  columns: readonly C[],
  stack: DataTableStack | null | undefined,
): StackedView<C> | null {
  if (!stack) return null;
  const by = new Map(columns.map((c) => [c.key, c]));
  const primary = by.get(stack.primary);
  if (!primary) return null;
  const end = stack.end ? (by.get(stack.end) ?? null) : null;
  // A column drawn once: the primary and the end never repeat on line two.
  const taken = new Set([primary.key, end?.key]);
  const meta = stack.meta.flatMap((k) => {
    const c = by.get(k);
    return c && !taken.has(c.key) ? [c] : [];
  });
  return { primary, end, meta, bare: new Set(stack.bare ?? []) };
}

/**
 * The phone columns contract (docs/plan-ux-rollout.md W5.3, 2.9 "Tables"):
 * what a row keeps below 640 px. Line one is the identity (`primary`, left) and
 * one figure (`trailing`, right, an amount in tabular numerals); line two is
 * the status dot and at most two facts (`meta`). Every other column moves into
 * the record. Replaces a page's `stack` and per-column `hideOnMobile` on a
 * phone; both are still read for one wave (until wave 6), then go.
 */
export interface DataTablePhone {
  /** The identity: a member, a title. */
  primary: string;
  /** One figure on the right of line one: an amount, an age. */
  trailing?: string;
  /** The status column, drawn first on line two (an AppStatusDot cell). */
  status?: string;
  /** At most two facts on line two (due date, unit). Extras are dropped. */
  meta?: string[];
}

export const PHONE_META_MAX = 2;

export interface PhoneView<C extends { key: string }> {
  primary: C;
  trailing: C | null;
  status: C | null;
  meta: C[];
  /** Meta columns named past the cap or not found: a page bug, warned in dev. */
  dropped: string[];
}

export function resolvePhone<C extends { key: string }>(
  columns: readonly C[],
  phone: DataTablePhone | null | undefined,
): PhoneView<C> | null {
  if (!phone) return null;
  const by = new Map(columns.map((c) => [c.key, c]));
  const primary = by.get(phone.primary);
  if (!primary) return null;
  const trailing = phone.trailing ? (by.get(phone.trailing) ?? null) : null;
  const status = phone.status ? (by.get(phone.status) ?? null) : null;
  const taken = new Set([primary.key, trailing?.key, status?.key]);
  const meta: C[] = [];
  const dropped: string[] = [];
  for (const k of phone.meta ?? []) {
    const c = by.get(k);
    if (!c || taken.has(k)) {
      if (!c) dropped.push(k);
      continue;
    }
    if (meta.length >= PHONE_META_MAX) dropped.push(k);
    else {
      meta.push(c);
      taken.add(k);
    }
  }
  return { primary, trailing, status, meta, dropped };
}

/**
 * "Show more" on a phone (pagination becomes a longer list): how many rows to
 * draw and how many the next tap adds. No `pageSize` = every row.
 */
export function phoneRowsShown(
  total: number,
  pageSize: number | null | undefined,
  pages: number,
): { shown: number; more: number } {
  if (!pageSize || pageSize <= 0) return { shown: total, more: 0 };
  const shown = Math.min(total, pageSize * Math.max(1, pages));
  return { shown, more: Math.min(pageSize, total - shown) };
}
