/** The loan's sheets close only once the page has the new list, so a document just added is there. */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, reactive, ref, watch } from "vue";
import LoanSheet from "~/components/Finances/Loan/LoanSheet.vue";
import RecordSheet from "~/components/Finances/Loan/RecordSheet.vue";
import { useSaving } from "../../core/app/composables/useSaving";

Object.assign(globalThis, { computed, reactive, ref, watch, useSaving });

const loan = {
  id: "L", title: "Roof loan", purpose: null, lender: null, loanMask: null, fund: null, startDate: "2027-01-01", openingOwed: null, openingOwedOn: null, creditLimit: null, drawUntil: null,
  payFrom: null, depositRequired: null, depositAccounts: [], depositNote: null, autopayRequired: false, assessmentsPledged: false, earlyNote: null, rateIfBroken: null, next: null, terms: [],
};
const stubs = {
  AppBottomSheet: { props: ["open"], template: "<div v-if='open'><slot /></div>" },
  AppButton: { props: ["saving"], template: "<button><slot /></button>" },
  Input: true, DateInput: true, Textarea: true,
};

/** Mounts a sheet whose reread ends when `finish` is called. */
function open(sheet: unknown, props: Record<string, unknown>) {
  let finish!: () => void;
  const reread = vi.fn(() => new Promise<void>((done) => (finish = done)));
  const w = mount(sheet as never, { props: { open: true, orgId: "o", loan, reread, ...props } as never, global: { stubs } });
  return { w, reread, finish: () => finish() };
}

async function closesAfterReread({ w, reread, finish }: ReturnType<typeof open>) {
  await w.get("form").trigger("submit");
  await flushPromises();
  expect(reread).toHaveBeenCalledOnce();
  expect(w.emitted("update:open")).toBeUndefined();
  finish();
  await flushPromises();
  expect(w.emitted("update:open")).toEqual([[false]]);
}

describe("the loan's sheets", () => {
  it("adds a document, and stays open until the list is reread", async () => {
    const post = vi.fn(async () => ({ id: "F" }));
    vi.stubGlobal("$fetch", post);
    const sheet = open(RecordSheet, { what: "file", today: "2027-01-01" });
    const input = sheet.w.get('[data-testid="loan-file"]');
    Object.defineProperty(input.element, "files", { value: [new File(["x"], "Agreement.pdf", { type: "application/pdf" })] });
    await input.trigger("change");
    await closesAfterReread(sheet);
    expect(post).toHaveBeenCalledWith("/api/org/loans/L/files", expect.objectContaining({ method: "POST" }));
  });

  it("changes the loan, and stays open until it is reread", async () => {
    vi.stubGlobal("$fetch", vi.fn(async () => ({ id: "L" })));
    await closesAfterReread(open(LoanSheet, { options: { vendors: [], funds: [], accounts: [] } }));
  });

  it("stays open with the reason, and rereads nothing, when the save fails", async () => {
    vi.stubGlobal("$fetch", vi.fn(async () => { throw new Error("no"); }));
    const { w, reread } = open(LoanSheet, { options: { vendors: [], funds: [], accounts: [] } });
    await w.get("form").trigger("submit");
    await flushPromises();
    expect(reread).not.toHaveBeenCalled();
    expect(w.emitted("update:open")).toBeUndefined();
    expect(w.find('[role="alert"]').exists()).toBe(true);
  });
});
