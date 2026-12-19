/**
 * checklistLaunch: under the setup checklist, Go live with payments shows each
 * fact once. Payouts is the checklist's own step; Dues stays only to say the
 * books are open and no schedule starts on or after that day.
 */
import { describe, it, expect } from "vitest";
import { checklistLaunch, type LaunchStep, type PaymentsLaunch } from "#core/shared/home/payments-launch";

const row = (key: string, done: boolean, detail = "", required = true): LaunchStep =>
  ({ key, label: key, detail, required, done, path: "/", mark: null, by: null, at: null, note: null, canMark: false }) as LaunchStep;

const launch = (dues: LaunchStep): PaymentsLaunch => ({
  steps: [row("payouts", true), row("funds", true), row("books", false, "Not open yet"), dues, row("owners_invited", false, "", false)],
  required: { done: 2, of: 4 },
  next: { key: "books", label: "Books opened", path: "/" },
  done: false,
  liveSince: null,
  today: "2026-12-19",
});

describe("checklistLaunch", () => {
  it("drops Payouts and a Dues row the checklist already says", () => {
    for (const detail of ["Open the books first", "No dues schedule yet"]) {
      const p = checklistLaunch(launch(row("dues", false, detail)));
      expect(p.steps.map((s) => s.key)).toEqual(["funds", "books", "owners_invited"]);
      expect(p.required).toEqual({ done: 1, of: 2 });
      expect(p.next?.key).toBe("books");
      expect(p.done).toBe(false);
    }
    expect(checklistLaunch(launch(row("dues", true, "First bill due Feb 1, 2027"))).steps.map((s) => s.key)).not.toContain("dues");
  });

  it("keeps Dues when no schedule starts on or after the first day, named for that", () => {
    const p = checklistLaunch(launch(row("dues", false, "No schedule starts on or after Jan 1, 2027")));
    expect(p.steps.find((s) => s.key === "dues")).toMatchObject({ label: "Dues start on your first day", done: false });
    expect(p.required).toEqual({ done: 1, of: 3 });
  });
});
