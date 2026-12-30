/**
 * AppButton (app/components/App/Button.vue): it says it is unavailable while
 * saving, and keeps a caller's own `aria-disabled` when it is not (the payee
 * panel's pause, docs/plan-bank-history-import.md F33).
 */
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import AppButton from "~/components/App/Button.vue";

describe("aria-disabled", () => {
  const attr = (props: Record<string, unknown>) => mount(AppButton, { props }).get("button").attributes("aria-disabled");

  it("is the caller's, the saving button's, or absent", () => {
    expect(attr({})).toBeUndefined();
    expect(attr({ "aria-disabled": true })).toBe("true");
    expect(attr({ saving: true })).toBe("true");
  });
});
