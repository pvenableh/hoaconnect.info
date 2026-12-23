import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lockNotice } from "#core/shared/ledger/close/lock-notice";

// The lock warning had no caller (walk #9). It now sits under the date of the forms that put money in a month.
describe("lock notice wired to the forms", () => {
  it("says it in plain words", () => {
    expect(lockNotice("2026-11-28", ["2026-11"])).toBe("November is signed off. This will be booked on December 1 as a November correction.");
    expect(lockNotice("2026-12-02", ["2026-11"])).toBeNull();
  });
  for (const [file, field] of [
    ["app/components/Expenses/PaySheet.vue", "form.paidDate"],
    ["app/components/Payment/ChargeForm.vue", "form.value.due_date"],
  ] as const) {
    it(`${file} shows it under the date`, () => {
      const src = readFileSync(file, "utf8");
      expect(src).toContain(`useLockNotice(() => props.orgId, () => ${field})`);
      expect(src).toContain('data-testid="lock-notice"');
    });
  }
  it("the composable reads the locked months route and stays silent when it refuses", () => {
    const src = readFileSync("core/app/composables/useLockNotice.ts", "utf8");
    expect(src).toContain("/api/org/ledger/month/locked");
    expect(src).toContain("() => [] as string[]");
  });
});
