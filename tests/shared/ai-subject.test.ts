/**
 * Every AI turn gets a subject with no model call (docs/plan-ai-access.md §2.18),
 * checked over the P7 question set.
 */
import { describe, it, expect } from "vitest";
import { AI_SUBJECTS, AI_SUBJECT_LABELS, subjectFor } from "../../core/shared/ai/subject";
import set from "../fixtures/ai-questions.json";

const questions: string[] = (set as any).questions.map((q: any) => q.q ?? q.question);

describe("subjectFor over the question set", () => {
  it("gives every question a known subject", () => {
    for (const q of questions) expect(AI_SUBJECTS, q).toContain(subjectFor(q));
  });

  it("leaves almost none in Other", () => {
    const other = questions.filter((q) => subjectFor(q) === "other");
    expect(other.length, other.join(" | ")).toBeLessThanOrEqual(2);
  });

  it.each([
    ["What do I owe?", "dues"],
    ["When are my dues due?", "dues"],
    ["Who is past due?", "dues"],
    ["What do the rules say about pets?", "pets"],
    ["What was decided about the EV chargers?", "parking"],
    ["When is the next board meeting?", "meetings"],
    ["Where are the latest minutes?", "meetings"],
    ["Who is the board president?", "board"],
    ["Who is the treasurer?", "board"],
    ["How do I file a maintenance request?", "maintenance"],
    ["Which requests are open?", "maintenance"],
    ["Should we hire a new landscaper?", "vendors"],
    ["When were the bylaws published?", "rules"],
    ["Why was the lobby carpet idea declined?", "projects"],
    ["What is the address of the building?", "members"],
  ])("%s → %s", (question, subject) => {
    expect(subjectFor(question)).toBe(subject);
  });

  it("uses the focused record only when the words say nothing", () => {
    expect(subjectFor("What happens next here?", "project")).toBe("projects");
    expect(subjectFor("What do I owe?", "project")).toBe("dues");
    expect(subjectFor("Tell me more", "no_such_type")).toBe("other");
    expect(subjectFor("", null)).toBe("other");
  });

  it("labels every subject", () => {
    expect(Object.keys(AI_SUBJECT_LABELS).sort()).toEqual([...AI_SUBJECTS].sort());
  });
});
