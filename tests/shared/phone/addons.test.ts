import { describe, it, expect } from "vitest";
import { ADDONS, ADDON_LIST, isPhoneAddon, isConnectionAddon, isStorageAddon, activeAddonsFromPrices } from "#core/shared/billing/addons";
import { phoneAddonsAfterReconcile, phoneAddonsOf } from "#core/shared/phone/addons";

describe("the phone add-ons in the registry", () => {
  it("are priced as the spec says and carry no storage or connection", () => {
    expect(ADDONS.phone_line).toMatchObject({ name: "Phone line", monthlyPrice: 19, yearlyPrice: 190, storageBytes: 0, connectionCategory: null });
    expect(ADDONS.phone_voice).toMatchObject({ name: "Custom voice", monthlyPrice: 6, yearlyPrice: 60, storageBytes: 0, connectionCategory: null });
    expect(ADDON_LIST.map((a) => a.key)).toEqual(expect.arrayContaining(["phone_line", "phone_voice"]));
  });

  it("isPhoneAddon names the two and no other", () => {
    expect(isPhoneAddon("phone_line")).toBe(true);
    expect(isPhoneAddon("phone_voice")).toBe(true);
    for (const k of ["extra_storage_100", "connection_access", "", null, undefined, 3]) expect(isPhoneAddon(k)).toBe(false);
    expect(isConnectionAddon("phone_line")).toBe(false);
    expect(isStorageAddon("phone_voice")).toBe(false);
  });

  it("reconcile reads them from their prices", () => {
    const map = activeAddonsFromPrices(["band", "pl_m"], { phone_line: { month: "pl_m", year: "pl_y" }, phone_voice: { month: "pv_m", year: "pv_y" } });
    expect(map).toEqual({ phone_line: true });
  });
});

describe("phoneAddonsAfterReconcile (docs/spec-phone-line.md §11.4)", () => {
  const both = { phone_line: true, phone_voice: true };

  it("a free community keeps what it had, whatever the subscription says", () => {
    const org = { is_free_account: true, active_addons: both };
    expect(phoneAddonsAfterReconcile(org, "active", {})).toEqual(both);
    expect(phoneAddonsAfterReconcile(org, "canceled", {})).toEqual(both);
    const none = { is_free_account: true, active_addons: {} };
    expect(phoneAddonsAfterReconcile(none, "active", { phone_line: true })).toEqual({});
  });

  it("a canceled status turns both off", () => {
    expect(phoneAddonsAfterReconcile({ active_addons: both }, "canceled", both)).toEqual({});
  });

  it("a voice item without a line item turns both off", () => {
    expect(phoneAddonsAfterReconcile({}, "active", { phone_voice: true })).toEqual({});
  });

  it("past due and trial are what the items say", () => {
    expect(phoneAddonsAfterReconcile({ active_addons: both }, "expired", both)).toEqual(both);
    expect(phoneAddonsAfterReconcile({}, "trial", { phone_line: true })).toEqual({ phone_line: true });
    expect(phoneAddonsAfterReconcile({ active_addons: both }, "active", {})).toEqual({});
  });

  it("other add-ons come through as reconciled, even when the phone is cut", () => {
    const out = phoneAddonsAfterReconcile({ active_addons: both }, "canceled", { extra_storage_100: true, ...both });
    expect(out).toEqual({ extra_storage_100: true });
    const kept = phoneAddonsAfterReconcile({ is_free_account: true, active_addons: { phone_line: true } }, "active", { extra_storage_100: true });
    expect(kept).toEqual({ extra_storage_100: true, phone_line: true });
  });

  it("phoneAddonsOf is safe on anything", () => {
    expect(phoneAddonsOf(null)).toEqual({ phone_line: false, phone_voice: false });
    expect(phoneAddonsOf({ phone_voice: true })).toEqual({ phone_line: false, phone_voice: true });
  });
});
