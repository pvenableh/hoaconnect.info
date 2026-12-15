/** useFirstLoad: a reread after a save is not a first load (docs/spec-saving-state.md). */
import { describe, it, expect } from "vitest";
import { ref } from "vue";
import { useFirstLoad } from "#core/app/composables/useFirstLoad";

describe("useFirstLoad", () => {
  it("is true until the first answer, and not for a reread", () => {
    const pending = ref(true);
    const first = useFirstLoad(pending);
    expect(first.value).toBe(true);
    pending.value = false;
    expect(first.value).toBe(false);
    pending.value = true;
    expect(first.value).toBe(false);
  });

  it("starts over when the key changes", () => {
    const pending = ref(false);
    const org = ref("a");
    const first = useFirstLoad(pending, () => org.value);
    org.value = "b";
    pending.value = true;
    expect(first.value).toBe(true);
    pending.value = false;
    expect(first.value).toBe(false);
  });
});
