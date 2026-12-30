/**
 * The statement upload sheet (docs/spec-past-books.md §2, §14.3): the preview
 * states a person can get (adds up, refused with the gap and the jump, rows
 * already here, a statement that overlaps the bank feed), the column map, and
 * what is sent; and a PDF (PB.8): read only when asked, the fix screen naming
 * the rows in doubt, the corrected statement sent back through the proof.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.stubGlobal("formatCalendarDay", (d: string | null) => d ?? "");

const phone = ref(false);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/acme${p}` }));

let answers: any[] = [];
const calls: Array<{ url: string; fields: Record<string, any> }> = [];
vi.stubGlobal("$fetch", async (url: string, opts: { body: FormData }) => {
  calls.push({ url, fields: Object.fromEntries(opts.body.entries()) });
  const next = answers.length > 1 ? answers.shift() : answers[0];
  if (next instanceof Error) throw next;
  return next;
});

const { default: UploadSheet } = await import("../../app/components/PastBooks/UploadSheet.vue");
const { default: AddAccountForm } = await import("../../app/components/PastBooks/AddAccountForm.vue");
const { default: PdfFix } = await import("../../app/components/PastBooks/PdfFix.vue");
const { default: PdfBatch } = await import("../../app/components/PastBooks/PdfBatch.vue");

const base = {
  state: "ready", format: "csv", headers: ["Date", "Description", "Amount", "Balance"], columnMap: null, mapProblem: null, startDate: "2027-01-01",
  periodStart: "2026-03-01", periodEnd: "2026-03-31", opening: 12400, closing: 15610, balancesFromFile: true, rowCount: 42, problems: [], afterStart: [],
  create: 42, alreadyHere: 0, notInFeed: [], notOnStatement: [], toWrite: 42, feedFrom: null, proof: { addsUp: true, gap: 0, jump: null }, warnings: [],
};

const pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const AppBottomSheet = defineComponent({ props: ["open"], setup: (p, { slots }) => () => (p.open ? h("section", [slots.default?.(), h("footer", slots.footer?.())]) : null) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const AppStatusDot = defineComponent({ props: ["label"], setup: (p) => () => h("span", p.label) });

async function upload(...preview: any[]) {
  answers = preview;
  const w = mount(UploadSheet, {
    props: { open: true, orgId: "org-1", accounts: [{ id: "old", name: "Old savings", mask: "1111", linked: false, statements: true, imports: [] }] },
    global: { components: { AppBottomSheet, AppButton, AppStatusDot, AppInput: pass, Label: pass, Icon: pass, NuxtLink: pass } },
  });
  const input = w.get('input[type="file"]');
  Object.defineProperty(input.element, "files", { value: [new File(["Date,Description"], "march.csv", { type: "text/csv" })], configurable: true });
  await input.trigger("change");
  await flushPromises();
  return w;
}
const importButton = (w: any) => w.get('[data-testid="upload-import"]').element as HTMLButtonElement;

beforeEach(() => {
  calls.length = 0;
  phone.value = false;
});

describe("adds up", () => {
  it("says so, counts the new rows and lets the person import", async () => {
    const w = await upload(base);
    expect(w.get('[data-testid="upload-adds-up"]').text()).toContain("Adds up");
    expect(w.get('[data-testid="upload-counts"]').text()).toContain("42 new rows to import.");
    expect(importButton(w).disabled).toBe(false);
    expect(calls[0]).toMatchObject({ url: "/api/org/past-books/imports/preview", fields: { orgId: "org-1", accountId: "old" } });
    expect(calls[0]!.fields).not.toHaveProperty("columnMap");

    answers = [{ written: 42, already: false }];
    await w.get('[data-testid="upload-import"]').trigger("click");
    await flushPromises();
    expect(calls[1]!.url).toBe("/api/org/past-books/imports");
    expect(calls[1]!.fields.clientKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(w.emitted("done")).toHaveLength(1);
  });
});

describe("refused", () => {
  it("names the gap and the first row that jumps, and cannot import", async () => {
    const w = await upload({
      ...base, state: "does_not_add_up", closing: 15580, proof: { addsUp: false, gap: -30, jump: { text: "The balance jumps by $30.00 after Mar 14: a row may be missing." } },
    });
    const text = w.get('[data-testid="upload-gap"]').text().replace(/\s+/g, " ");
    expect(text).toContain("it starts at $12,400.00, its rows add $3,210.00, and it ends at $15,580.00 (−$30.00)");
    expect(text).toContain("after Mar 14");
    expect(importButton(w).disabled).toBe(true);
  });

  it("an Import the server refuses shows the preview it found", async () => {
    const w = await upload(base);
    answers = [Object.assign(new Error("422"), { data: { message: "This statement does not add up.", data: { preview: { ...base, state: "does_not_add_up", proof: { addsUp: false, gap: -30, jump: null } } } } })];
    await w.get('[data-testid="upload-import"]').trigger("click");
    await flushPromises();
    expect(w.get('[data-testid="upload-error"]').text()).toBe("This statement does not add up.");
    expect(w.find('[data-testid="upload-gap"]').exists()).toBe(true);
    expect(w.emitted("done")).toBeUndefined();
  });
});

describe("rows already here", () => {
  it("are counted, not imported again", async () => {
    const w = await upload({ ...base, create: 11, toWrite: 11, alreadyHere: 31 });
    expect(w.get('[data-testid="upload-counts"]').text().replace(/\s+/g, " ")).toBe("11 new rows to import. 31 rows are already here.");
  });
});

describe("overlap with the bank feed", () => {
  const overlap = {
    ...base, create: 0, toWrite: 0, alreadyHere: 40, feedFrom: "2026-03-05",
    notInFeed: [{ line: 7, date: "2026-03-09", amount: 400, name: "ZELLE PAT LEE" }],
    notOnStatement: [{ id: "t9", date: "2026-03-20", amount: -25, name: "BANK FEE" }],
  };

  it("lists both sides unticked, and a tick reads the statement again with that line", async () => {
    const w = await upload(overlap, { ...overlap, toWrite: 1 });
    expect(w.get('[data-testid="upload-not-in-feed"]').text()).toContain("ZELLE PAT LEE");
    expect(w.get('[data-testid="upload-not-on-statement"]').text()).toContain("BANK FEE");
    const box = w.get('input[type="checkbox"]');
    expect((box.element as HTMLInputElement).checked).toBe(false);
    expect(calls[0]!.fields).not.toHaveProperty("includeNotInFeed");
    await box.setValue(true);
    await flushPromises();
    expect(calls[1]!.fields.includeNotInFeed).toBe("[7]");
  });
});

describe("columns and balances", () => {
  const needsMap = { ...base, state: "needs_map", proof: null, mapProblem: "Choose the date column." };

  it("asks which column is which, and sends the choice", async () => {
    const w = await upload(needsMap, base);
    await w.get("#pb-col-date").setValue("Date");
    await w.get("#pb-col-description").setValue("Description");
    await w.get("#pb-col-amount").setValue("Amount");
    await w.get('[data-testid="upload-map"]').trigger("submit");
    await flushPromises();
    expect(JSON.parse(calls[1]!.fields.columnMap)).toEqual({ date: "Date", dateFormat: "MM/DD/YYYY", description: "Description", amount: "Amount", balance: null });
    expect(w.find('[data-testid="upload-adds-up"]').exists()).toBe(true);
  });

  it("on a phone, says to map columns on a computer", async () => {
    phone.value = true;
    const w = await upload(needsMap);
    expect(w.get('[data-testid="upload-map-desk"]').text()).toContain("Open on a computer to map columns");
    expect(w.find('[data-testid="upload-map"]').exists()).toBe(false);
  });

  it("asks for balances a file does not have", async () => {
    const w = await upload({ ...base, state: "needs_balances", opening: null, closing: null, balancesFromFile: false, proof: null });
    expect(w.find('[data-testid="upload-balances"]').exists()).toBe(true);
    expect(importButton(w).disabled).toBe(true);
  });
});

describe("a PDF statement", () => {
  const model = defineComponent({
    inheritAttrs: false,
    props: ["modelValue"],
    emits: ["update:modelValue"],
    setup: (p, { emit, attrs }) => () => h("input", { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
  });
  const statement = {
    periodStart: "2025-03-01", periodEnd: "2025-03-31", opening: 1000, closing: 1350,
    rows: [
      { date: "2025-03-03", description: "ZELLE FROM PAT LEE", amount: 100, balance: 1100, page: 1 },
      { date: "2025-03-09", description: "FPL", amount: 350, balance: 1300, page: 2 },
      { date: "2025-03-12", description: "INTEREST", amount: 50, balance: 1350, page: 2 },
    ],
  };
  const pdfBase = { ...base, format: "pdf", headers: [], periodStart: "2025-03-01", periodEnd: "2025-03-31", opening: 1000, closing: 1350, rowCount: 3, create: 3, toWrite: 3, doubt: [] };
  const doubtful = { ...pdfBase, state: "does_not_add_up", proof: { addsUp: false, gap: -200, jump: null }, doubt: [{ line: 2, date: "2025-03-09", amount: -200 }] };

  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:march", revokeObjectURL: () => undefined }));

  async function choosePdf() {
    const w = mount(UploadSheet, {
      props: { open: true, orgId: "org-1", accounts: [{ id: "old", name: "Old savings", mask: "1111", linked: false, statements: true, imports: [] }] },
      global: { components: { AppBottomSheet, AppButton, AppStatusDot, AppInput: model, DateInput: model, Label: pass, Icon: pass, NuxtLink: pass, PastBooksPdfFix: PdfFix } },
    });
    const input = w.get('input[type="file"]');
    Object.defineProperty(input.element, "files", { value: [new File(["%PDF-1.7"], "march.pdf", { type: "application/pdf" })], configurable: true });
    await input.trigger("change");
    await flushPromises();
    return w;
  }

  it("is not read until asked: reading uses AI credits", async () => {
    const w = await choosePdf();
    expect(calls).toHaveLength(0);
    expect(w.get('[data-testid="upload-pdf"]').text()).toContain("AI credits");
    answers = [{ ...pdfBase, pdf: statement, credits: 40 }];
    await w.get('[data-testid="upload-read-pdf"]').trigger("click");
    await flushPromises();
    expect(calls.map((c) => c.url)).toEqual(["/api/org/past-books/imports/read-pdf"]);
    expect(w.find('[data-testid="upload-adds-up"]').exists()).toBe(true);
    expect(w.find('[data-testid="pdf-fix"]').exists()).toBe(false);

    answers = [{ written: 3, already: false }];
    await w.get('[data-testid="upload-import"]').trigger("click");
    await flushPromises();
    expect(calls[1]!.url).toBe("/api/org/past-books/imports");
    expect(JSON.parse(calls[1]!.fields.pdfStatement)).toEqual(statement);
  });

  it("names the row in doubt; the correction goes back through the proof, not the assistant", async () => {
    const w = await choosePdf();
    answers = [{ ...doubtful, pdf: { ...statement, rows: statement.rows.map((r, i) => (i === 1 ? { ...r, amount: 150 } : r)) }, credits: 40 }];
    await w.get('[data-testid="upload-read-pdf"]').trigger("click");
    await flushPromises();
    const rows = w.findAll('[data-testid="pdf-doubt"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("The balance jumps by $200.00 here");
    expect(importButton(w).disabled).toBe(true);
    // The PDF shows at the page of the row in doubt.
    expect(w.get('[data-testid="pdf-page"]').attributes("src")).toBe("blob:march#page=2");

    await rows[0]!.get('[data-field="amount"]').setValue("350");
    answers = [{ ...pdfBase }];
    await w.get('[data-testid="pdf-check"]').trigger("click");
    await flushPromises();
    expect(calls[1]!.url).toBe("/api/org/past-books/imports/preview");
    expect(JSON.parse(calls[1]!.fields.pdfStatement).rows[1]).toEqual({ date: "2025-03-09", description: "FPL", amount: 350, balance: 1300, page: 2 });
    expect(importButton(w).disabled).toBe(false);
  });

  it("the assistant off for this person: says so and points to CSV or OFX", async () => {
    const w = await choosePdf();
    answers = [Object.assign(new Error("403"), { statusCode: 403, data: { statusMessage: "AI not available", data: { ai: "assistant", why: "not_in_audience" } } })];
    await w.get('[data-testid="upload-read-pdf"]').trigger("click");
    await flushPromises();
    expect(w.get('[data-testid="upload-error"]').text()).toBe("Reading PDFs uses the assistant, which is not on for you here. Upload the bank's CSV or OFX instead.");
  });
});

describe("several monthly PDFs at once", () => {
  const PastBooksPdfBatch = PdfBatch;
  const month = (m: number, state = "ready") => {
    const mm = String(m).padStart(2, "0");
    return {
      ...base, format: "pdf", headers: [], state, periodStart: `2025-${mm}-01`, periodEnd: `2025-${mm}-28`, opening: 1000 + 75 * (m - 1), closing: 1000 + 75 * m,
      rowCount: 2, create: 2, toWrite: 2, doubt: state === "ready" ? [] : [{ line: 1, date: `2025-${mm}-03`, amount: 10 }], warnings: [], credits: 40,
      proof: { addsUp: state === "ready", gap: state === "ready" ? 0 : 10, jump: null },
      pdf: { periodStart: `2025-${mm}-01`, periodEnd: `2025-${mm}-28`, opening: 1000 + 75 * (m - 1), closing: 1000 + 75 * m, rows: [{ date: `2025-${mm}-03`, description: "ZELLE", amount: 100, balance: null, page: 1 }] },
    };
  };
  const accounts = [
    { id: "old", name: "Old savings", mask: "1111", linked: false, statements: true, imports: [] },
    { id: "other", name: "Other", mask: "2222", linked: false, statements: true, imports: [] },
  ];

  async function drop(names: string[], oneAccount = true) {
    const w = mount(UploadSheet, {
      props: { open: true, orgId: "org-1", accounts: oneAccount ? [accounts[0]!] : accounts },
      global: { components: { AppBottomSheet, AppButton, AppStatusDot, AppInput: pass, DateInput: pass, Label: pass, Icon: pass, NuxtLink: pass, PastBooksPdfFix: PdfFix, PastBooksPdfBatch } },
    });
    const input = w.get('input[type="file"]');
    Object.defineProperty(input.element, "files", { value: names.map((n) => new File([`%PDF ${n}`], n, { type: n.endsWith(".pdf") ? "application/pdf" : "text/csv" })), configurable: true });
    await input.trigger("change");
    await flushPromises();
    return w;
  }
  const statuses = (w: any) => w.findAll('[data-testid="batch-month"]').map((r: any) => r.attributes("data-status"));
  const urls = () => calls.map((c) => c.url.split("/").pop());

  it("shows the reads and their cost before any is made, oldest first", async () => {
    const w = await drop(["20250228-statements.pdf", "20250128-statements.pdf"]);
    expect(calls).toHaveLength(0);
    const cost = w.get('[data-testid="batch-cost"]').text();
    expect(cost).toContain("2 statements to read, about");
    expect(cost).toContain("AI credits");
    expect(w.findAll('[data-testid="batch-month"]').map((r) => r.text())[0]).toContain("20250128");
    expect(statuses(w)).toEqual(["not_read", "not_read"]);
    expect(w.find('[data-testid="upload-import"]').exists()).toBe(false);
  });

  it("waits for the account", async () => {
    const w = await drop(["a.pdf", "b.pdf"], false);
    expect(w.find('[data-testid="batch-account"]').exists()).toBe(true);
    expect(w.find('[data-testid="batch-run"]').exists()).toBe(false);
    await w.get("#pb-account").setValue("other");
    await flushPromises();
    expect(statuses(w)).toEqual(["not_read", "not_read"]);
  });

  it("refuses a drop with a CSV in it", async () => {
    const w = await drop(["a.pdf", "b.csv"]);
    expect(w.get('[data-testid="upload-error"]').text()).toContain("choose PDF statements only");
    expect(w.find('[data-testid="pdf-batch"]').exists()).toBe(false);
  });

  it("reads and imports each month; a month needing fixing is opened and imported without a second read", async () => {
    const w = await drop(["2025-01.pdf", "2025-02.pdf"]);
    answers = [month(1), { written: 2, already: false }, month(2, "does_not_add_up")];
    await w.get('[data-testid="batch-run"]').trigger("click");
    await flushPromises();
    expect(urls()).toEqual(["read-pdf", "imports", "read-pdf"]);
    expect(statuses(w)).toEqual(["imported", "fix"]);
    expect(w.get('[data-testid="batch-spent"]').text()).toBe("80 AI credits used.");
    expect(w.emitted("done")).toHaveLength(1);

    answers = [month(2, "does_not_add_up")];
    await w.get('[data-testid="batch-fix"]').trigger("click");
    await flushPromises();
    expect(w.find('[data-testid="pdf-fix"]').exists()).toBe(true);
    answers = [month(2)];
    await w.get('[data-testid="pdf-check"]').trigger("click");
    await flushPromises();
    answers = [{ written: 2, already: false }];
    await w.get('[data-testid="upload-import"]').trigger("click");
    await flushPromises();
    expect(urls()).toEqual(["read-pdf", "imports", "read-pdf", "preview", "preview", "imports"]);
    expect(statuses(w)).toEqual(["imported", "imported"]);
    expect(w.emitted("done")).toHaveLength(2);
  });

  it("names a missing month", async () => {
    const w = await drop(["2025-01.pdf", "2025-03.pdf"]);
    answers = [month(1), { written: 2, already: false }, month(3), { written: 2, already: false }];
    await w.get('[data-testid="batch-run"]').trigger("click");
    await flushPromises();
    expect(w.get('[data-testid="batch-gaps"]').text().replace(/\s+/g, " ")).toContain("opens at $1,150.00");
  });

  it("Stop finishes the month being read; Read the Left carries on without it", async () => {
    const w = await drop(["2025-01.pdf", "2025-02.pdf"]);
    let release!: (v: unknown) => void;
    answers = [new Promise((r) => (release = r)), { written: 2, already: false }];
    await w.get('[data-testid="batch-run"]').trigger("click");
    await w.get('[data-testid="batch-stop"]').trigger("click");
    release(month(1));
    await flushPromises();
    expect(statuses(w)).toEqual(["imported", "not_read"]);

    // Closed and opened again: the list is still there, and the account stays.
    await w.setProps({ open: false });
    await w.setProps({ open: true });
    expect(statuses(w)).toEqual(["imported", "not_read"]);
    expect((w.get("#pb-account").element as HTMLSelectElement).disabled).toBe(true);

    calls.length = 0;
    answers = [month(2), { written: 2, already: false }];
    expect(w.get('[data-testid="batch-run"]').text()).toBe("Read the 1 Left");
    await w.get('[data-testid="batch-run"]').trigger("click");
    await flushPromises();
    expect(urls()).toEqual(["read-pdf", "imports"]);
    expect(statuses(w)).toEqual(["imported", "imported"]);
  });
});

describe("a bank it knows", () => {
  async function chooseFile(name: string, accounts: any[]) {
    answers = [{ ...base, bank: "Chase" }];
    const w = mount(UploadSheet, {
      props: { open: true, orgId: "org-1", accounts },
      global: { components: { AppBottomSheet, AppButton, AppStatusDot, PastBooksAddAccountForm: AddAccountForm, AppInput: pass, Label: pass, Icon: pass, NuxtLink: pass, FundsFundSelect: pass } },
    });
    const input = w.get('input[type="file"]');
    expect(input.attributes("accept")).toContain(".qbo");
    Object.defineProperty(input.element, "files", { value: [new File(["x"], name)], configurable: true });
    await input.trigger("change");
    await flushPromises();
    return w;
  }
  const account = (id: string, mask: string) => ({ id, name: id, mask, linked: false, statements: true, imports: [] });

  it("chooses the account the file names and says the columns are matched", async () => {
    const w = await chooseFile("Chase3333_Activity.csv", [account("a", "1111"), account("b", "3333")]);
    expect(calls[0]!.fields.accountId).toBe("b");
    expect(w.get('[data-testid="upload-bank"]').text()).toBe("This is a Chase file. Its columns are already matched.");
  });

  it("says when no account here ends in those digits", async () => {
    const w = await chooseFile("Chase9999_Activity.csv", [account("a", "1111"), account("b", "3333")]);
    expect(calls).toHaveLength(0);
    expect(w.get('[data-testid="upload-no-such-account"]').text()).toContain("ending 9999. Add that account first");
  });

  it("adds the account the file names, chooses it and reads the file (F29)", async () => {
    const w = await chooseFile("Chase9999_Activity.csv", [account("a", "1111"), account("b", "3333")]);
    await w.get('[data-testid="upload-add-account"]').trigger("click");
    const form = w.findComponent(AddAccountForm);
    expect(form.props("initialMask")).toBe("9999");
    form.vm.$emit("added", account("new", "9999"));
    await flushPromises();
    expect(w.emitted("account-added")).toHaveLength(1);
    expect(calls[0]!.fields.accountId).toBe("new");
  });
});

describe("rows left out", () => {
  const stray = { ...base, rowCount: 34, leftOut: { pending: 2, earlier: 8, later: 0 }, stray: 8, earlierFrom: "2025-01-01" };

  it("says what is pending, and a cleared box keeps the earlier year's rows", async () => {
    const w = await upload(stray, { ...stray, leftOut: { pending: 2, earlier: 0, later: 0 } });
    expect(w.get('[data-testid="upload-pending"]').text()).toBe("2 rows are still pending at the bank and were left out. They will come in with your next download.");
    const box = w.get('[data-testid="upload-stray"] input');
    expect(w.get('[data-testid="upload-stray"]').text()).toContain("Leave out 8 rows from before");
    expect((box.element as HTMLInputElement).checked).toBe(true);
    await box.setValue(false);
    await flushPromises();
    expect(calls[1]!.fields.keepEarlier).toBe("1");
    expect((w.get('[data-testid="upload-stray"] input').element as HTMLInputElement).checked).toBe(false);
  });

  it("offers only the earlier rows, then says how many were left out", async () => {
    const late = { ...base, state: "after_start", rowCount: 600, proof: null, afterStart: Array.from({ length: 426 }, (_, i) => ({ line: i })) };
    const w = await upload(late, { ...base, leftOut: { pending: 0, earlier: 0, later: 426 }, laterFrom: "2026-01-01" });
    expect(w.get('[data-testid="upload-after-start"]').text()).toContain("426 rows are dated on or after");
    await w.get('[data-testid="upload-only-earlier"]').trigger("click");
    await flushPromises();
    expect(calls[1]!.fields.onlyBeforeStart).toBe("1");
    expect(w.get('[data-testid="upload-later"]').text()).toContain("426 rows dated Jan 1, 2026 or later were left out.");
  });

  it("has no button when every row is late, and names a closed year", async () => {
    const all = await upload({ ...base, state: "after_start", rowCount: 2, proof: null, afterStart: [{ line: 1 }, { line: 2 }] });
    expect(all.get('[data-testid="upload-after-start"]').text()).toContain("so there is nothing to upload here");
    expect(all.find('[data-testid="upload-only-earlier"]').exists()).toBe(false);
    const closed = await upload({ ...base, state: "year_refused", years: [{ year: 2025, reason: "closed", message: "2025 is closed." }] });
    expect(closed.get('[data-testid="upload-year-refused"]').text()).toBe("2025 is closed.");
    expect(importButton(closed).disabled).toBe(true);
  });
});
