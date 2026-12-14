/**
 * Which modules each kind of money approval runs under (plan §7: role →
 * module → QuickBooks). An approval is seen and decided while any one of its
 * kind's modules is on: an expense's under Expenses, a charge's, a credit's
 * and a refund's under Payments, a fund transfer's under Funds (as its
 * routes are), an opening adjustment's under Payments or Funds, as
 * the opening routes are (docs/spec-payments-desk.md §21.2). Pure.
 */
export type MoneyApprovalKindAny = "spend" | "void" | "waive" | "move" | "transfer" | "credit" | "refund" | "opening" | "plan";

export const APPROVAL_KIND_MODULES: Readonly<Record<MoneyApprovalKindAny, readonly string[]>> = {
  spend: ["expenses"],
  void: ["expenses"],
  waive: ["payments"],
  move: ["payments"],
  credit: ["payments"],
  refund: ["payments"],
  plan: ["payments"],
  transfer: ["funds"],
  opening: ["payments", "funds"],
};

/** Every module some approval runs under: the list routes need at least one on. */
export const ANY_APPROVAL_MODULE: readonly string[] = ["payments", "expenses", "funds"];

/** The modules an approval of this kind needs (any one); an unknown kind needs Payments. */
export const modulesForKind = (kind: unknown): readonly string[] => APPROVAL_KIND_MODULES[kind as MoneyApprovalKindAny] ?? ["payments"];

/** Whether an approval of this kind is visible with the modules `on` reports. */
export const kindVisible = (kind: unknown, on: (module: string) => boolean): boolean => modulesForKind(kind).some(on);
