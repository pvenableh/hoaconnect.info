import { describe, it, expect } from "vitest";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_KEYS,
  INCOME_GROUPS,
  expenseCategoryLabel,
  incomeGroupOf,
} from "#core/shared/finance/categories";
import { EXPENSE_CATEGORY_VALUES, createExpenseBody } from "#core/shared/expenses/expense-writes";

describe("the expense categories", () => {
  it("are the spec's twelve, in its table order, with loan interest beside bank fees", () => {
    expect(EXPENSE_CATEGORIES.map((c) => [c.key, c.label])).toEqual([
      ["insurance", "Insurance"],
      ["landscaping", "Landscaping and grounds"],
      ["utilities", "Utilities"],
      ["maintenance", "Repairs and maintenance"],
      ["management", "Management"],
      ["professional", "Legal and professional"],
      ["admin", "Administration"],
      ["taxes_licenses", "Taxes and licenses"],
      ["bank_fees", "Bank and processing fees"],
      ["loan_interest", "Loan interest"],
      ["reserve_projects", "Reserve projects"],
      ["amenities", "Amenities"],
      ["other", "Other"],
    ]);
  });

  it("keeps the six keys already on rows", () => {
    for (const key of ["maintenance", "utilities", "insurance", "landscaping", "admin", "other"]) {
      expect(EXPENSE_CATEGORY_KEYS).toContain(key);
    }
  });

  it("are what the expense route accepts", () => {
    expect(EXPENSE_CATEGORY_VALUES).toEqual(EXPENSE_CATEGORY_KEYS);
    const body = (category: string) => ({ orgId: "o", expense: { title: "T", amount: 1, category } });
    expect(createExpenseBody.safeParse(body("bank_fees")).success).toBe(true);
    expect(createExpenseBody.safeParse(body("hvac")).success).toBe(false);
  });

  it("labels a missing or unknown key as Other", () => {
    expect(expenseCategoryLabel("professional")).toBe("Legal and professional");
    expect(expenseCategoryLabel(null)).toBe("Other");
    expect(expenseCategoryLabel("nonsense")).toBe("Other");
  });
});

describe("the income groups", () => {
  it("put every request type in one group, fines with the fees", () => {
    const types = INCOME_GROUPS.flatMap((g) => [...g.types]);
    expect(types.length).toBe(new Set(types).size);
    for (const t of ["late_fee", "interest", "collection_cost", "fine"]) expect(incomeGroupOf(t)).toBe("fees");
    expect(incomeGroupOf("monthly_dues")).toBe("dues");
    expect(incomeGroupOf("credit")).toBe("paid_ahead");
    expect(incomeGroupOf(undefined)).toBe("other");
  });
});
