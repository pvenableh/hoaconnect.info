/**
 * Removing a statement or an account in Setup (docs/spec-bank-history-import.md
 * F5, F17): a labelled statement asks a second time, and an account with
 * nothing uploaded can go.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.stubGlobal("formatCalendarDay", (d: string | null) => d ?? "");
vi.stubGlobal("usePhoneLayout", () => ref(false));
const confirm = vi.fn(async (_: { title: string; body: string; confirmLabel: string }) => true);
vi.stubGlobal("useConfirm", () => ({ confirm }));

let labelled = 0;
const calls: Array<{ url: string; body?: any }> = [];
vi.stubGlobal("$fetch", async (url: string, o: { body?: any } = {}) => {
  calls.push({ url, body: o.body });
  if (url.includes("/imports/") && labelled && !o.body?.clearLabels) {
    throw Object.assign(new Error("409"), { data: { data: { reason: "import_in_use", labelled, matched: 0 } } });
  }
  return {};
});

const { default: StatementAccounts } = await import("../../app/components/PastBooks/StatementAccounts.vue");
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const none = defineComponent({ setup: () => () => null });

const imp = { id: "i1", periodStart: "2025-01-01", periodEnd: "2025-12-31", rowCount: 300, state: "imported", file: null };
const account = (imports: unknown[]) => ({ id: "old", name: "Old savings", mask: "1111", linked: false, statements: true, imports });
const show = (imports: unknown[]) =>
  mount(StatementAccounts, {
    props: { orgId: "org-1", past: { canUpload: true, startDate: "2026-01-01", accounts: [account(imports)] } as any },
    global: { components: { AppButton, AppBottomSheet: none, PastBooksStatementWizard: none } },
  });
const press = async (w: ReturnType<typeof show>, label: string) => {
  await w.findAll("button").find((b) => b.text() === label)!.trigger("click");
  await flushPromises();
};

beforeEach(() => {
  labelled = 0;
  calls.length = 0;
  confirm.mockClear();
});

describe("Download as CSV", () => {
  it("offers each statement and each year of an account", () => {
    const w = show([imp, { ...imp, id: "draft", state: "draft", periodStart: "2024-01-01", periodEnd: "2024-12-31" }]);
    expect(w.findAll('[data-testid="statement-csv"]').map((a) => a.attributes("href"))).toEqual(["/api/org/past-books/accounts/old/rows.csv?orgId=org-1&statement=i1"]);
    expect(w.findAll('[data-testid="year-csv"]').map((a) => a.text())).toEqual(["Download 2025 as CSV"]);
  });
});

describe("removing", () => {
  it("a labelled statement asks again, then takes the labels with it", async () => {
    labelled = 212;
    const w = show([imp]);
    await press(w, "Remove");
    expect(confirm.mock.calls[1]![0]).toMatchObject({
      title: "Remove the statement and its labels?",
      body: "212 of its rows are labelled. Those labels go too. This can't be undone.",
      confirmLabel: "Remove Both",
    });
    expect(calls.map((c) => c.body)).toEqual([undefined, { clearLabels: true }]);
  });

  it("an account with nothing uploaded can be removed", async () => {
    const w = show([]);
    await press(w, "Remove Account");
    expect(confirm.mock.calls[0]![0].body).toContain("Nothing is uploaded to it. This can't be undone.");
    expect(calls[0]!.url).toBe("/api/org/past-books/accounts/old");
  });
});
