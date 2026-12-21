// What a chart says under the pointer.
//
// unovis's Vue tooltip has no slot: it shows what a `triggers` function (or the
// crosshair's `template`) returns. The charts used to pass a slot, which was
// dropped, so no chart ever showed a tooltip. This builds the node to return.
// Text goes in as text, never as HTML: a project or vendor name is typed by a
// person. The look is `.chart-tip` and the --vis-* block in theme.css.

export interface ChartTipRow {
  label: string;
  value: string;
  color?: string;
}

export interface ChartTip {
  title: string;
  /** Quiet words after the title: a total, a share. */
  note?: string;
  rows?: ChartTipRow[];
  /** Plain lines under the title: dates, a detail. */
  lines?: (string | null | undefined)[];
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function chartTip(tip: ChartTip): HTMLElement {
  const root = el("div", "chart-tip");
  const title = el("div", "chart-tip__title", tip.title);
  if (tip.note) title.append(el("span", "chart-tip__note", ` · ${tip.note}`));
  root.append(title);
  for (const line of tip.lines ?? []) if (line) root.append(el("div", "chart-tip__line", line));
  for (const r of tip.rows ?? []) {
    const row = el("div", "chart-tip__row");
    const dot = el("span", "chart-tip__dot");
    if (r.color) dot.style.backgroundColor = r.color;
    row.append(dot, el("span", "chart-tip__label", r.label), el("span", "chart-tip__value", r.value));
    root.append(row);
  }
  return root;
}

/** The row the page gave us: unovis hands some marks a record that wraps it. */
export const chartDatum = <T>(d: unknown): T => {
  const w = d as { datum?: T; data?: T } | null;
  return (w?.datum ?? w?.data ?? d) as T;
};
