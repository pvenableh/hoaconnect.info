/**
 * The statement upload wizard (docs/plan-bank-pdf-wizard.md): every account's
 * PDFs in one drop, the account asked and never guessed, each file read once,
 * a free check, then the imports. Requests are mocked; the statements are
 * made up.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.stubGlobal("formatCalendarDay", (d: string | null) => d ?? "");
const phone = ref(false);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/acme${p}` }));
vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined }));

interface Call { url: string; name: string; fields: Record<string, any> }
const calls: Call[] = [];
/** What each file's statement holds, by file name. */
let statements: Record<string, { last4: string | null; month: string; rows?: number; error?: unknown }> = {};
/** A preview's state, and an import's refusal, by file name. */
let states: Record<string, string> = {};
let refusals: Record<string, unknown> = {};
let hold: Promise<void> | null = null;

vi.stubGlobal("$fetch", async (url: string, opts: { body: FormData }) => {
  const fields = Object.fromEntries(opts.body.entries()) as Record<string, any>;
  const name = (fields.file as File).name;
  const short = url.split("/").pop()!;
  calls.push({ url: short, name, fields });
  const s = statements[name]!;
  if (short === "read-pdf") {
    if (hold) await hold;
    if (s.error) throw s.error;
    const rows = Array.from({ length: s.rows ?? 2 }, () => ({ date: `${s.month}-05`, description: "ZELLE", amount: 1, balance: null, page: 1 }));
    return { last4: s.last4, credits: 40, pdf: { periodStart: `${s.month}-01`, periodEnd: `${s.month}-28`, opening: 100, closing: 100 + rows.length, rows } };
  }
  if (short === "preview") {
    const pdf = JSON.parse(fields.pdfStatement);
    const state = states[name] ?? "ready";
    return { state, format: "pdf", rowCount: pdf.rows.length, toWrite: pdf.rows.length, create: pdf.rows.length, alreadyHere: 0, afterStart: [], years: [], problems: [], notInFeed: [], notOnStatement: [], warnings: [], doubt: [], proof: { addsUp: state === "ready", gap: state === "ready" ? 0 : 412, jump: null }, opening: pdf.opening, closing: pdf.closing, periodStart: pdf.periodStart, periodEnd: pdf.periodEnd, startDate: "2027-01-01" };
  }
  if (refusals[name]) throw refusals[name];
  return { written: 2, already: false };
});

const { default: Wizard } = await import("../../app/components/PastBooks/StatementWizard.vue");
const { default: PdfFix } = await import("../../app/components/PastBooks/PdfFix.vue");
const { default: StatementCheck } = await import("../../app/components/PastBooks/StatementCheck.vue");

const pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const AppBottomSheet = defineComponent({ props: ["open", "dirty", "description"], setup: (p, { slots }) => () => (p.open ? h("section", [h("p", p.description), slots.default?.(), h("footer", slots.footer?.())]) : null) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const UploadSheet = defineComponent({ props: ["open", "file"], setup: (p) => () => (p.open ? h("div", { "data-testid": "sheet-stub" }, p.file?.name) : null) });
const AddForm = defineComponent({ name: "AddAccountForm", props: ["initialMask"], emits: ["added", "cancel"], setup: () => () => h("form") });

const account = (id: string, mask: string | null, imports: any[] = []) => ({ id, name: id, mask, linked: false, statements: true, imports });
const past = (accounts = [account("checking", "5129"), account("savings", "5872"), account("reserve", "7011")]) => ({ canUpload: true, startDate: "2027-01-01", closedMonths: [], accounts });

function mountWizard(props: Record<string, unknown> = {}) {
  return mount(Wizard, {
    props: { open: true, orgId: "org-1", past: past(), ...props },
    global: {
      components: { AppBottomSheet, AppButton, AppDropTarget: pass, AiSpendMark: pass, AppStatusDot: pass, AppInput: pass, DateInput: pass, Label: pass, Icon: pass, NuxtLink: pass, PastBooksPdfFix: PdfFix, PastBooksStatementCheck: StatementCheck, PastBooksUploadSheet: UploadSheet },
      stubs: { AddAccountForm: AddForm },
    },
  });
}
const settle = async () => {
  for (let i = 0; i < 20; i++) {
    await flushPromises();
    await new Promise((r) => setTimeout(r, 0));
  }
};
/** Each name is its own file: its name is part of its bytes. */
const file = (name: string, copy = name) => new File([`%PDF ${copy}`], name, { type: name.endsWith(".pdf") ? "application/pdf" : "text/csv" });
async function drop(w: any, files: File[]) {
  const input = w.get('[data-testid="wizard-input"]');
  Object.defineProperty(input.element, "files", { value: files, configurable: true });
  await input.trigger("change");
  await settle();
}
const click = async (w: any, id: string) => {
  await w.get(`[data-testid="${id}"]`).trigger("click");
  await settle();
};
const made = (url: string) => calls.filter((c) => c.url === url);

beforeEach(() => {
  calls.length = 0;
  statements = {};
  states = {};
  refusals = {};
  hold = null;
  phone.value = false;
  sessionStorage.clear();
});

const pdf = (name: string, last4: string | null, month: string) => {
  statements[name] = { last4, month };
  return file(name);
};

describe("three accounts in one drop", () => {
  it("lists them by account, shows the cost, reads once each and imports oldest first", async () => {
    const w = mountWizard();
    await drop(w, [pdf("2025-02.checking.5129.pdf", "5129", "2025-02"), pdf("2025-01.savings.5872.pdf", "5872", "2025-01"), pdf("2025-01.checking.5129.pdf", "5129", "2025-01"), pdf("2025-01.reserve.7011.pdf", "7011", "2025-01")]);
    expect(calls).toHaveLength(0);
    expect(w.findAll("section[data-account]")).toHaveLength(3);
    expect(w.get('[data-testid="wizard-cost"]').text()).toContain("4 statements to read, about");
    expect(w.get('[data-testid="wizard-read"]').text()).toBe("Read 4 Statements");

    await click(w, "wizard-read");
    expect(made("read-pdf")).toHaveLength(4);
    expect(made("read-pdf")[0]!.fields).not.toHaveProperty("accountId");
    expect(w.findAll('[data-testid="wizard-summary"]').map((s) => s.text())).toEqual(["2 ready", "1 ready", "1 ready"]);
    expect(w.get('[data-testid="wizard-total"]').text()).toContain("8 rows, Jan 2025 to Feb 2025. Every one adds up.");

    await click(w, "wizard-import");
    expect(made("imports").map((c) => [c.fields.accountId, c.name.slice(0, 7)])).toEqual([["checking", "2025-01"], ["checking", "2025-02"], ["savings", "2025-01"], ["reserve", "2025-01"]]);
    expect(new Set(made("imports").map((c) => c.fields.clientKey)).size).toBe(4);
    expect(w.get('[data-testid="wizard-done"]').text()).toBe("4 statements are in Past Years.");
    expect(w.emitted("done")).toHaveLength(1);
    expect(w.findAll('[data-testid="wizard-csv"]').map((a) => [a.text(), a.attributes("href")])).toEqual(
      ["checking", "savings", "reserve"].map((id) => ["Download 2025 as CSV", `/api/org/past-books/accounts/${id}/rows.csv?orgId=org-1&year=2025`]),
    );
  });
});

describe("the account is asked, never guessed", () => {
  it("places an unnamed file by the statement, with one read", async () => {
    const w = mountWizard();
    await drop(w, [pdf("march.pdf", "5872", "2025-03")]);
    expect(w.find('[data-testid="wizard-later"]').exists()).toBe(true);
    await click(w, "wizard-read");
    expect(made("read-pdf")).toHaveLength(1);
    expect(made("preview").map((c) => c.fields.accountId)).toEqual(["savings"]);
  });

  it("adds a missing account midway with no second read", async () => {
    const w = mountWizard();
    await drop(w, [pdf("statements-9999-.pdf", "9999", "2025-01")]);
    expect(w.get('[data-testid="wizard-question"]').text()).toContain("Account ending 9999 isn't here yet.");
    await click(w, "wizard-read");
    expect(made("preview")).toHaveLength(0);
    await click(w, "wizard-add-account");
    const form = w.findComponent(AddForm);
    expect(form.props("initialMask")).toBe("9999");
    // The new account comes back without `imports`.
    form.vm.$emit("added", { id: "new", name: "New", mask: "9999" });
    await settle();
    expect(made("read-pdf")).toHaveLength(1);
    expect(made("preview").map((c) => c.fields.accountId)).toEqual(["new"]);
    expect(w.emitted("account-added")).toHaveLength(1);
  });

  it("asks when the file name and the statement disagree", async () => {
    const w = mountWizard();
    await drop(w, [pdf("statements-5129-.pdf", "5872", "2025-01")]);
    await click(w, "wizard-read");
    expect(w.get('[data-testid="wizard-question"]').text()).toContain("The file name says 5129 but the statement says 5872. Which account is this?");
    expect(made("preview")).toHaveLength(0);
    expect(w.find('[data-testid="wizard-import"]').exists()).toBe(false);
    const pick = w.get('[data-testid="wizard-pick"]');
    expect((pick.element as HTMLSelectElement).value).toBe("savings");
    await click(w, "wizard-use-account");
    expect(made("preview").map((c) => c.fields.accountId)).toEqual(["savings"]);
  });

  it("asks once about a misread ending, then holds no month for it", async () => {
    const w = mountWizard();
    await drop(w, [pdf("2025-01.checking.5129.pdf", "9129", "2025-01"), pdf("2025-02.checking.5129.pdf", "9129", "2025-02")]);
    await click(w, "wizard-read");
    expect(w.findAll('[data-testid="wizard-question"]')).toHaveLength(1);
    expect(w.get('[data-testid="wizard-question"]').text()).toContain("The statement reads ••9129, this account is ••5129.");
    expect((w.get('[data-testid="wizard-pick"]').element as HTMLSelectElement).value).toBe("checking");
    await click(w, "wizard-use-account");
    expect(w.find('[data-testid="wizard-question"]').exists()).toBe(false);
    expect(w.get('[data-testid="wizard-import"]').text()).toBe("Import 2 Statements");
    expect(made("read-pdf")).toHaveLength(2);
  });

  it("on a phone, adding an account is for a computer", async () => {
    phone.value = true;
    const w = mountWizard();
    await drop(w, [pdf("statements-9999-.pdf", "9999", "2025-01")]);
    expect(w.get('[data-testid="wizard-question"]').text()).toContain("Add this account on a computer.");
    expect(w.find('[data-testid="wizard-add-account"]').exists()).toBe(false);
  });
});

describe("paying once", () => {
  it("stop, close and carry on reads nothing twice", async () => {
    const w = mountWizard();
    await drop(w, [pdf("2025-01.account.5129.pdf", "5129", "2025-01"), pdf("2025-02.account.5129.pdf", "5129", "2025-02")]);
    let release!: () => void;
    hold = new Promise((r) => (release = r));
    await click(w, "wizard-read");
    expect(w.get('[data-testid="wizard-running"]').text()).toContain("Reading 1 of 2. Keep this page open.");
    await w.setProps({ open: false });
    release();
    await settle();
    expect(made("read-pdf")).toHaveLength(1);
    await w.setProps({ open: true });
    hold = null;
    expect(w.get('[data-testid="wizard-read-left"]').text()).toBe("Read 1 Statement");
    await click(w, "wizard-read-left");
    expect(made("read-pdf").map((c) => c.name.slice(0, 7))).toEqual(["2025-01", "2025-02"]);
  });

  it("keeps a reading through a reload until it is imported", async () => {
    const files = [pdf("2025-01.account.5129.pdf", "5129", "2025-01")];
    const first = mountWizard();
    await drop(first, files);
    await click(first, "wizard-read");
    first.unmount();

    const w = mountWizard();
    await drop(w, files);
    expect(w.get('[data-testid="wizard-read"]').text()).toBe("Check 1 Statement");
    await click(w, "wizard-read");
    expect(made("read-pdf")).toHaveLength(1);
    await click(w, "wizard-import");
    expect(sessionStorage.length).toBe(0);
  });

  it("a read that may have been charged waits for Read Again", async () => {
    const w = mountWizard();
    const files = [pdf("2025-01.account.5129.pdf", "5129", "2025-01")];
    statements["2025-01.account.5129.pdf"]!.error = Object.assign(new Error("422"), { statusCode: 422, data: { message: "The assistant could not read this PDF." } });
    await drop(w, files);
    await click(w, "wizard-read");
    expect(w.get('[data-testid="wizard-attention"]').attributes("data-standing")).toBe("could_not_read");
    expect(w.find('[data-testid="wizard-read-left"]').exists()).toBe(false);
    delete statements["2025-01.account.5129.pdf"]!.error;
    await click(w, "wizard-read-again");
    expect(made("read-pdf")).toHaveLength(2);
    expect(w.find('[data-testid="wizard-import"]').exists()).toBe(true);
  });

  it("does not read the same file twice, or one already filed", async () => {
    const filed = { id: "i", state: "imported", periodStart: "2025-01-01", periodEnd: "2025-01-28", opening: 1, closing: 2, fileName: "old.pdf", fileSize: file("old.pdf").size };
    const w = mountWizard({ past: past([account("checking", "5129", [filed])]) });
    const one = pdf("2025-02.account.5129.pdf", "5129", "2025-02");
    await drop(w, [file("old.pdf"), one, file("2025-02 copy.account.5129.pdf", "2025-02.account.5129.pdf")]);
    expect(w.text()).toContain("Already in Past Years.");
    expect(w.text()).toContain("The same file as 2025-02.account.5129.pdf.");
    expect(w.get('[data-testid="wizard-read"]').text()).toBe("Read 1 Statement");
  });
});

describe("check and fix", () => {
  it("keeps December's rows when an older statement is in the drop", async () => {
    const w = mountWizard();
    states["2024-12.account.5129.pdf"] = "does_not_add_up";
    await drop(w, [pdf("2025-01.account.5129.pdf", "5129", "2025-01"), pdf("2024-12.account.5129.pdf", "5129", "2024-12")]);
    await click(w, "wizard-read");
    const sent = (month: string) => made("preview").filter((c) => c.name.startsWith(month)).at(-1)!.fields.keepEarlier;
    expect(sent("2025-01")).toBe("1");
    expect(sent("2024-12")).toBeUndefined();
    expect(w.get('[data-testid="wizard-attention"]').text()).toContain("December 2024 doesn't add up: $412.00 is unaccounted for.");

    await click(w, "wizard-fix");
    expect(w.find('[data-testid="pdf-fix"]').exists()).toBe(true);
    await click(w, "wizard-back");
    expect(w.find('[data-testid="pdf-fix"]').exists()).toBe(false);
  });

  it("names a missing month and offers the file", async () => {
    const w = mountWizard();
    await drop(w, [pdf("2025-03.account.5129.pdf", "5129", "2025-03"), pdf("2025-05.account.5129.pdf", "5129", "2025-05")]);
    expect(w.get('[data-testid="wizard-no-file"]').text()).toBe("No file for April 2025. Add it now, or carry on.");
    await click(w, "wizard-read");
    expect(w.get('[data-testid="wizard-missing"]').text()).toContain("April 2025 is missing.");
    expect(w.get('[data-month="2025-04"]').attributes("aria-label")).toBe("April 2025: Missing");
  });

  it("a month refused at import goes back to the list and the rest carry on", async () => {
    const w = mountWizard();
    await drop(w, [pdf("2025-01.account.5129.pdf", "5129", "2025-01"), pdf("2025-02.account.5129.pdf", "5129", "2025-02")]);
    await click(w, "wizard-read");
    refusals["2025-01.account.5129.pdf"] = Object.assign(new Error("409"), { statusCode: 409, data: { message: "2025 is closed.", data: { reason: "year_refused", preview: { state: "year_refused", rowCount: 2, toWrite: 2, afterStart: [], years: [{ year: 2025, message: "2025 is closed." }] } } } });
    await click(w, "wizard-import");
    expect(made("imports")).toHaveLength(2);
    expect(w.get('[data-testid="wizard-done"]').text()).toBe("1 statement is in Past Years.");
    expect(w.get('[data-testid="wizard-attention"]').text()).toContain("2025 is closed.");
    await click(w, "wizard-leave-out");
    expect(w.find('[data-testid="wizard-attention"]').exists()).toBe(false);
  });

  it("never says the words the board would not know", async () => {
    const w = mountWizard();
    await drop(w, [pdf("2025-01.account.5129.pdf", "5129", "2025-01")]);
    await click(w, "wizard-read");
    expect(w.text()).not.toMatch(/reconcile|parse|batch|proof|dedupe|mask/i);
  });
});

describe("a bank download", () => {
  it("alone, opens the upload sheet straight away", async () => {
    const w = mountWizard();
    await drop(w, [file("march.csv")]);
    expect(w.get('[data-testid="sheet-stub"]').text()).toBe("march.csv");
    expect(w.emitted("update:open")).toEqual([[false]]);
  });

  it("among PDFs, is listed with Open", async () => {
    const w = mountWizard();
    await drop(w, [pdf("2025-01.account.5129.pdf", "5129", "2025-01"), file("march.csv")]);
    expect(w.find('[data-testid="sheet-stub"]').exists()).toBe(false);
    await click(w, "wizard-open");
    expect(w.get('[data-testid="sheet-stub"]').text()).toBe("march.csv");
  });
});
