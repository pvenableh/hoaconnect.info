/** Which moments are worth telling residents, and the drafts for them. Made-up data. */
import { describe, expect, it } from "vitest";
import { answerUpdate, checkUpdates, madeMoment, type UpdateFacts } from "#core/shared/projects/updates";

const TODAY = "2027-02-01";
const facts = (project: object = {}, steps: UpdateFacts["steps"] = []): UpdateFacts => ({
  project: { title: "Roof", status: "active", start_date: "2027-03-03", due_date: "2027-05-01", date_created: "2027-01-30T10:00:00Z", ...project },
  steps,
});
const step = (id: string, over: object = {}) => ({ id, title: "Tear off", status: "scheduled", kind_hint: "milestone", event_date: "2027-03-10", ...over });
const check = (f: UpdateFacts, stored: unknown = null) => checkUpdates(f, stored, TODAY);
/** A project looked at once and answered, ready for something to happen. */
const told = (f: UpdateFacts) => answerUpdate(f, null, "made", TODAY);

describe("the moments", () => {
  it("asks about a new project, with its start", () => {
    const { moment, changed } = check(facts());
    expect(moment).toMatchObject({ key: "made", question: "Tell residents Roof starts March 3, 2027?", subject: "New project: Roof" });
    expect(moment!.html.match(/<p>/g)).toHaveLength(3);
    expect(changed).toBe(true);
  });

  it("does not ask about an old project, or what finished long before", () => {
    const f = facts({ date_created: "2026-01-01" }, [step("a", { status: "completed", event_date: "2026-06-01" })]);
    expect(check(f).moment).toBeNull();
    expect(check(facts({ date_created: "2026-01-01", status: "completed", completion_date: "2026-03-01" })).moment).toBeNull();
  });

  it("still asks about a wizard's project shown to residents long after it was made", () => {
    const f = facts({ date_created: "2026-10-01" });
    expect(check(f, { seen: [], dates: {} }).moment?.key).toBe("made");
  });

  it("asks when a milestone or finish step is done, never a payment or warranty", () => {
    const before = told(facts({}, [step("a"), step("p", { kind_hint: "payment" })]));
    const after = facts({}, [step("a", { status: "completed" }), step("p", { kind_hint: "payment", status: "completed" })]);
    expect(check(after, before).moment).toMatchObject({ key: "done:a", question: "Tell residents Tear off is done?" });
    expect(check(after, answerUpdate(after, before, "done:a", TODAY)).moment).toBeNull();
    // Made before its hint was known to matter, a payment's date is never the next thing told.
    expect(check(facts({}, [step("a", { status: "completed" }), step("n", { kind_hint: "notice", type: "milestone", is_milestone: true, title: "Last day to give notice" })]), told(facts({}, [step("a")]))).moment!.html).not.toContain("notice");
    const warranty = told(facts({}, [step("w", { kind_hint: "warranty" })]));
    expect(check(facts({}, [step("w", { kind_hint: "warranty", status: "completed" })]), warranty).moment).toBeNull();
  });

  it("counts a date as moved only past 7 days from the one stored", () => {
    const before = told(facts());
    expect(check(facts({ start_date: "2027-03-10" }), before).moment).toBeNull();
    const moved = facts({ start_date: "2027-03-20" });
    const { moment } = check(moved, before);
    expect(moment).toMatchObject({ key: "moved:start:2027-03-20", question: "Tell residents the start of Roof moved to March 20, 2027?" });
    expect(moment!.html).toContain("was March 3, 2027 and is now March 20, 2027");
    expect(check(moved, answerUpdate(moved, before, moment!.key, TODAY)).moment).toBeNull();
  });

  it("adds up two small moves, and keeps a new step's date to compare with", () => {
    const first = check(facts({}, [step("a")]), told(facts())) ;
    expect(first.changed).toBe(true);
    expect(first.state.dates.a).toBe("2027-03-10");
    const nudged = check(facts({}, [step("a", { event_date: "2027-03-15" })]), first.state);
    expect(nudged.moment).toBeNull();
    expect(check(facts({}, [step("a", { event_date: "2027-03-19" })]), nudged.state).moment?.key).toBe("moved:a:2027-03-19");
  });

  it("asks once when the project is completed, and nothing older after it", () => {
    const before = told(facts({}, [step("a")]));
    const done = facts({ status: "completed", completion_date: "2027-01-31" }, [step("a", { status: "completed" })]);
    expect(check(done, before).moment?.key).toBe("completed");
    const answered = answerUpdate(done, before, "completed", TODAY);
    expect(check(done, answered).moment).toBeNull();
    expect(check(facts({}, [step("a", { status: "completed" })]), answered).moment).toBeNull();
  });
});

describe("what a draft says", () => {
  it("does not put the wizard's own date names inside a sentence", () => {
    const starts = (d: string) => step("s", { title: "Work starts", kind_hint: "start", event_date: d });
    const ends = (over: object = {}) => step("e", { title: "Work ends", kind_hint: "finish", event_date: "2027-05-01", ...over });
    const moved = check(facts({}, [starts("2027-03-25")]), told(facts({}, [starts("2027-03-03")]))).moment!;
    expect(moved).toMatchObject({ key: "moved:s:2027-03-25", question: "Tell residents the start of Roof moved to March 25, 2027?" });
    expect(moved.html).toContain("The start has a new date in our project: Roof.");
    const done = check(facts({}, [ends({ status: "completed" })]), told(facts({}, [ends()]))).moment!;
    expect(done.question).toBe("Tell residents the work is done?");
    expect(done.html).toContain("The work is now done");
    const next = check(facts({}, [step("a", { status: "completed" }), starts("2027-03-03")]), told(facts({}, [step("a"), starts("2027-03-03")]))).moment!;
    expect(next.html).toContain("Next on the schedule is the start of the work, on March 3, 2027.");
    // A name someone typed is kept.
    const own = (d: string) => step("s", { title: "Scaffolding up", kind_hint: "start", event_date: d });
    expect(check(facts({}, [own("2027-03-25")]), told(facts({}, [own("2027-03-03")]))).moment!.question).toBe("Tell residents Scaffolding up moved to March 25, 2027?");
  });

  it("never carries a price, an email or a phone number", () => {
    const f = facts({ title: "Roof $48,000" }, [
      step("a", { title: "Call Acme 305-555-0100", status: "completed" }),
      step("b", { title: "Pay 12,500 to jo@acme.test", event_date: "2027-03-12" }),
    ]);
    const drafts = [madeMoment(f, TODAY), check(f, { seen: ["made"], dates: {} }).moment!];
    for (const d of drafts) expect(`${d.question} ${d.subject} ${d.html}`).not.toMatch(/48,000|\$|555|acme\.test|12,500/);
  });

  it("escapes a title", () => {
    expect(madeMoment(facts({ title: "Roof <b> & gate" }), TODAY).html).toContain("Roof &lt;b&gt; &amp; gate");
  });
});
