/**
 * How a recent-activity row shows its amount on the payments page. Money in
 * reads "+", money out "−"; a payment that didn't go through (a returned bank
 * payment, a failed card) moved no money, so it carries no sign and reads muted
 * and struck through (8.3's walk saw a return read "+$180.00").
 */
export type ActivityTone = "in" | "out" | "void";

export function activityAmount(row: { kind: "in" | "out" | string; state?: string | null }): { sign: string; tone: ActivityTone } {
  if (row.state === "failed") return { sign: "", tone: "void" };
  return row.kind === "in" ? { sign: "+", tone: "in" } : { sign: "−", tone: "out" };
}
