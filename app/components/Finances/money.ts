/** Whole dollars read best on a dashboard; cents show only when there are some. */
export const money = (n: number): string =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }).format(n);

/** "$122.8k": for a column too narrow for the whole amount. */
export const shortMoney = (n: number): string => {
  const a = Math.abs(n);
  const text = a >= 999_950 ? `${(a / 1_000_000).toFixed(1)}m` : a >= 1000 ? `${(a / 1000).toFixed(1)}k` : String(Math.round(a));
  return `${n < 0 ? "−" : ""}$${text.replace(".0", "")}`;
};
