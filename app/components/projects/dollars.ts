/** "$136,128" or "$4,565.58": a project's money, cents only when there are any. */
export const dollars = (v: number | string | null | undefined): string => {
  const n = Number(v) || 0;
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
};
