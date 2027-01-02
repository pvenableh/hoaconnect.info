/** The paper wizard's state (app/components/projects/paper-wizard.ts, docs/plan-contract-to-project.md §6.4). Made-up data; requests are mocked. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { amountOf, afterWords, createErrorOf, foundOn, readErrorOf, usePaperWizard } from "../../app/components/projects/paper-wizard";
import { emptyPaperFacts } from "../../core/shared/projects/from-paper";

const fetched = vi.fn();
vi.stubGlobal("$fetch", fetched);
beforeEach(() => void fetched.mockReset());

const pdf = (name = "roof.pdf", type = "application/pdf") => new File(["%PDF"], name, { type });
const on = (value: unknown, page = 1) => ({ value, page, words: null });
const read = () => ({
  ...emptyPaperFacts(),
  kind: on("contract"), title: on("Roof repair"), vendorName: on("Acme Roofing"), price: on(10000, 2), signedOn: on("2027-01-10"), startsOn: on({ on: "2027-02-01" }), endsOn: on({ on: "2027-04-01" }),
  payments: [
    { label: "Deposit", amount: 3000, percent: null, when: { on: "2027-01-15" }, page: 3, words: "due on signing" },
    { label: "Balance", amount: 7000, percent: null, when: { on: "2027-04-10" }, page: 3, words: null },
  ],
});
const make = (o: Partial<Parameters<typeof usePaperWizard>[0]> = {}) => reactive(usePaperWizard({ orgId: () => "o1", picksVendor: () => false, today: () => "2027-01-01", ...o }));
async function readIn(w: ReturnType<typeof make>, facts: unknown = read()) {
  fetched.mockResolvedValueOnce({ facts, credits: 40 });
  w.choose(pdf());
  await w.read();
}
/** Typed in by hand, up to the dates screen. */
function typed(w: ReturnType<typeof make>) {
  w.next();
  w.setFact("vendorName", "Acme Roofing");
  w.setFact("kind", "contract");
  w.setFact("title", "Roof repair");
  w.next();
  w.next();
}
const sent = (n: number) => {
  const form = fetched.mock.calls[n]![1].body as FormData;
  return { plan: JSON.parse(String(form.get("plan"))), file: form.get("file") };
};
const refusal = (statusCode: number | undefined, data: object = {}) => ({ statusCode, data: { statusCode, data } });

describe("words", () => {
  it("reads an amount as a person writes it", () => {
    expect([amountOf("$12,500"), amountOf("12.345"), amountOf(" ")]).toEqual([12500, 12.35, null]);
    expect(amountOf("about 5")).toBeNaN();
    expect(amountOf("99999999999")).toBeNaN();
  });
  it("says a day that is counted from another, and where a line was found", () => {
    expect(afterWords({ after: { count: 30, unit: "days", from: "signing" } })).toBe("30 days after signing");
    expect(afterWords({ after: { count: 1, unit: "months", from: "finish" } })).toBe("1 month after the work ends");
    expect(afterWords({ after: { count: 0, unit: "days", from: "signing" } })).toBe("On signing");
    expect(afterWords({ on: "2027-01-01" })).toBeNull();
    expect([foundOn({ page: 3, words: null }), foundOn({ page: null, words: null })]).toEqual(["Found on page 3", null]);
  });
});

describe("the paper", () => {
  it("takes a PDF or a photo up to 4 MB, and keeps the one it has when refusing another", () => {
    const w = make();
    w.choose(pdf());
    w.choose(pdf("notes.txt", "text/plain"));
    expect(w.fileProblem).toContain("PDF or a photo");
    const big = pdf("big.pdf");
    Object.defineProperty(big, "size", { value: 5 * 1024 * 1024 });
    w.choose(big);
    expect(w.fileProblem).toContain("4 MB");
    expect(w.file?.name).toBe("roof.pdf");
  });

  it("fills in the check screen, and says what it cost and what is not there", async () => {
    const w = make();
    await readIn(w);
    expect(w.screen).toBe("check");
    expect(w.valueOf("price")).toBe(10000);
    expect([w.noteOf("price"), w.noteOf("warrantyEndsOn")]).toEqual(["Found on page 2", "Not in the paper"]);
    expect(w.spent).toBe(40);
    expect(w.notice).toBe("");
  });

  it("goes on to typing, with the file kept, when nothing could be read", async () => {
    const w = make();
    await readIn(w, emptyPaperFacts());
    expect(w.screen).toBe("check");
    expect(w.notice).toContain("type it in here");
    expect(w.file).not.toBeNull();
    expect(w.noteOf("price")).toBeNull();
  });

  it.each([
    [402, {}, "credits are used up"],
    [402, { error: "member_cap" }, "credits are used up"],
    [403, { error: "member_cap" }, "allowance"],
    [403, {}, "not on for you"],
    [413, {}, "over 4 MB"],
    [undefined, {}, "didn't get an answer"],
  ])("a refused reading (%s) says why and goes on to typing", async (status, data, words) => {
    const w = make();
    w.choose(pdf());
    fetched.mockRejectedValueOnce(refusal(status, data));
    await w.read();
    expect(w.screen).toBe("check");
    expect(w.notice).toContain(words);
    expect(w.reading).toBe(false);
  });

  it("does not write over what the person typed first", async () => {
    const w = make();
    w.setFact("price", 9000);
    await readIn(w);
    expect(w.valueOf("price")).toBe(9000);
    expect(w.valueOf("title")).toBe("Roof repair");
  });

  it("drops an answer that comes after starting over", async () => {
    const w = make();
    let answer!: (v: unknown) => void;
    fetched.mockReturnValueOnce(new Promise((r) => (answer = r)));
    w.choose(pdf());
    const reading = w.read();
    w.clear();
    answer({ facts: read(), credits: 40 });
    await reading;
    expect([w.screen, w.valueOf("price"), w.reading, w.dirty]).toEqual(["paper", null, false, false]);
  });
});

describe("checking it", () => {
  it("says the first thing missing, only once Next is pressed", () => {
    const w = make();
    w.next();
    expect(w.tried).toBe(false);
    expect(w.next()).toBe(false);
    expect([w.screen, w.tried, w.problem]).toEqual(["check", true, "Say who it is from."]);
    w.setFact("vendorName", "Acme");
    w.setFact("kind", "proposal");
    w.setFact("title", "Roof");
    w.setFact("price", NaN);
    expect(w.problem).toContain("price");
    w.setFact("price", 10);
    w.addPayment();
    w.setPayment(w.facts.payments[0]!.id, { amount: NaN });
    expect(w.problem).toContain("payments");
    w.removeRow("payments", w.facts.payments[0]!.id);
    w.setFact("startsOn", { on: "2027-03-01" });
    w.setFact("endsOn", { on: "2027-02-01" });
    expect(w.problem).toContain("ends before it starts");
  });

  it("asks for a vendor to be picked where there is a directory to pick from", () => {
    const w = make({ picksVendor: () => true });
    w.next();
    w.setFact("vendorName", "Acme");
    expect(w.problem).toBe("Say who it is from.");
    w.setVendor({ name: "Acme" });
    expect(w.problem).not.toBe("Say who it is from.");
  });

  it("works the plan out again after a change, and keeps what was changed later", async () => {
    const w = make();
    await readIn(w);
    const [deposit, balance] = w.facts.payments.map((p) => p.id);
    w.editProject({ title: "The roof" });
    w.editDate(balance!, { title: "Last payment", date: "2027-05-05" });
    w.removeDate("start");
    w.reorder([balance!, deposit!, "finish"]);
    w.setFact("price", 12000);
    w.setFact("endsOn", { on: "2027-04-20" });
    expect(w.project).toMatchObject({ title: "The roof", budget: 12000 });
    expect(w.dates.map((d) => [d.title, d.date])).toEqual([["Last payment", "2027-05-05"], ["Deposit", "2027-01-15"], ["Work ends", "2027-04-20"]]);
    expect(w.takenOff).toBe(1);
  });

  it("keeps an edited date with its own payment when another is removed", async () => {
    const w = make();
    await readIn(w);
    const [deposit, balance] = w.facts.payments.map((p) => p.id);
    w.editDate(balance!, { date: "2027-05-05" });
    w.removeRow("payments", deposit!);
    expect(w.dates.find((d) => d.kind === "payment")).toMatchObject({ key: balance, title: "Balance", date: "2027-05-05" });
  });

  it("works out a day counted from signing once that day is known", () => {
    const w = make();
    w.addPayment();
    const { id } = w.facts.payments[0]!;
    w.setPayment(id, { label: "Deposit", when: { after: { count: 30, unit: "days", from: "signing" } } });
    expect(w.worksOutTo("payment", id)).toBeNull();
    w.setFact("signedOn", "2027-01-10");
    expect(w.worksOutTo("payment", id)).toBe("2027-02-09");
  });
});

describe("the project and its dates", () => {
  it("joins the project it was opened from, and hides a phase of a hidden one", () => {
    const project = { id: "p1", title: "Roof", team: "t1", parent: null, memberVisible: false };
    const w = make({ project: () => project });
    expect([w.mode, w.target?.id]).toEqual(["paper", "p1"]);
    w.setMode("phase");
    w.setFact("kind", "contract");
    expect(w.project.memberVisible).toBe(false);
  });

  it("will not make a phase of a phase, or go on with no project chosen", () => {
    const w = make();
    w.go("project");
    w.setMode("paper");
    expect(w.problem).toBe("Choose the project.");
    w.setTarget({ id: "p2", title: "Flashing", team: null, parent: "p1", memberVisible: true });
    expect(w.problem).toBeNull();
    w.setMode("phase");
    expect(w.problem).toContain("a phase already");
  });

  it("reminds only for a day still to come", async () => {
    const w = make();
    await readIn(w);
    const key = w.facts.payments[0]!.id;
    expect(w.dates.find((d) => d.key === key)).toMatchObject({ canRemind: true, remind: true });
    w.editDate(key, { date: "2026-12-01" });
    expect(w.dates.find((d) => d.key === key)).toMatchObject({ canRemind: false, remind: false });
  });

  it("adds a date, asks for its name, and puts back what was taken off", async () => {
    const w = make();
    await readIn(w);
    w.go("dates");
    const key = w.addDate();
    expect(w.problem).toContain("name");
    w.removeDate(key);
    w.removeDate("start");
    expect(w.problem).toBeNull();
    w.putBack();
    expect(w.dates.some((d) => d.key === "start")).toBe(true);
  });
});

describe("names residents will see", () => {
  const priced = () => ({ ...read(), milestones: [{ label: "Tear off, $3,000", when: null, page: 3, words: null }] });
  it("stops a price in a date's name only while residents can see the project", async () => {
    const w = make();
    await readIn(w, priced());
    w.go("dates");
    expect(w.problem).toContain("Tear off, $3,000");
    w.editProject({ memberVisible: false });
    expect(w.problem).toBeNull();
    w.editProject({ memberVisible: true });
    w.editDate(w.dates.find((d) => d.kind === "milestone")!.key, { title: "Tear off" });
    expect(w.problem).toBeNull();
  });
  it("lets a payment's name say its price: residents are not shown that step", async () => {
    const w = make();
    await readIn(w, { ...read(), payments: [{ label: "Deposit of $3,000", amount: 3000, percent: null, when: null, page: 3, words: null }] });
    w.go("dates");
    expect(w.dates.some((d) => d.title.includes("$3,000"))).toBe(true);
    expect(w.problem).toBeNull();
  });
  it("looks at the project the paper joins, and at a new one's name", async () => {
    const shown = { id: "p1", title: "Roof", team: null, parent: null, memberVisible: true };
    const w = make({ project: () => shown });
    await readIn(w, priced());
    w.go("dates");
    expect(w.problem).toContain("Residents will see");
    w.setTarget({ ...shown, memberVisible: false });
    expect(w.problem).toBeNull();
    const fresh = make();
    await readIn(fresh);
    fresh.go("project");
    fresh.editProject({ title: "Roof, call 305-555-0100" });
    expect(fresh.problem).toContain("Residents will see");
  });
});

describe("Create Project", () => {
  it("sends the plan and the file once, and stops at the finish", async () => {
    const w = make({ leadTeams: () => ["t1"] });
    await readIn(w);
    w.next();
    w.next();
    const answer = { projectId: "p9", already: false, made: { vendors: 1, papers: 1, projects: 1, steps: 4 } };
    fetched.mockResolvedValueOnce(answer);
    expect(await w.create()).toEqual(answer);
    const { plan, file } = sent(1);
    expect((file as File).name).toBe("roof.pdf");
    expect(plan).toMatchObject({ vendor: { name: "Acme Roofing" }, record: { kind: "contract", title: "Roof repair", amount: 10000 }, project: { mode: "new", team: "t1", title: "Roof repair", budget: 10000 } });
    expect(plan.steps).toHaveLength(4);
    expect([w.screen, w.dirty]).toEqual(["done", false]);
  });

  it("presses again under the same id, and takes a new one after starting over", async () => {
    const w = make();
    typed(w);
    fetched.mockRejectedValueOnce(refusal(500)).mockResolvedValueOnce({ projectId: "p9", already: true, made: {} }).mockResolvedValueOnce({ projectId: "p10" });
    await w.create();
    await w.create();
    expect(sent(1).plan.wizardId).toBe(sent(0).plan.wizardId);
    w.clear();
    typed(w);
    await w.create();
    expect(sent(2).plan.wizardId).not.toBe(sent(0).plan.wizardId);
  });

  it.each([
    [402, {}, ""],
    [403, {}, "can't add a contract"],
    [403, { reason: "not_your_team" }, "team you lead"],
    [404, { reason: "no_project" }, "That project is no longer here"],
    [404, {}, "no longer in this community"],
    [409, { reason: "not_ready" }, "nothing was made"],
    [409, { reason: "half_made" }, "administrator"],
    [413, {}, "over 4 MB"],
    [500, {}, "Try again"],
    [undefined, {}, "Nothing is made twice"],
  ])("a refusal (%s %o) is said in words, and nothing typed is lost", async (status, data, words) => {
    const w = make();
    typed(w);
    const before = JSON.stringify(w.body());
    fetched.mockRejectedValueOnce(refusal(status as number, data));
    expect(await w.create()).toBeNull();
    expect(w.createProblem).toContain(words);
    expect(w.createProblem.length).toBeGreaterThan(10);
    expect(w.createProblem).not.toMatch(/pnpm|_|undefined/);
    expect([w.screen, w.dirty, JSON.stringify(w.body())]).toEqual(["dates", true, before]);
  });

  it("has words for anything else too", () => {
    for (const e of [{}, new Error("x"), refusal(503)]) for (const say of [readErrorOf, createErrorOf]) expect(say(e).length).toBeGreaterThan(10);
  });
});
