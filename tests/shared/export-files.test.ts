import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { exportFileBase, exportFileFilter, exportFilesLeftOut } from "#core/shared/export/files";
import { buildManifest, renderReadme } from "#core/shared/export/manifest";
import { NOT_LOAN_FILE, NOT_TRANSACTION_FILE, NOT_VENDOR_FILE, NOT_PAST_QUESTION_FILE, RECORD_FILE_MARKS } from "#core/shared/records/files";

const archive = (tier: "full" | "shareable", questions: number) => {
  const omitted = exportFilesLeftOut(tier);
  return buildManifest({
    tier,
    generatedAt: "2026-12-31T00:00:00.000Z",
    organization: { id: "o", name: "Test", slug: "test" },
    collections: tier === "full" ? [{ collection: "past_questions", label: "Questions", file: "data/past_questions.json", rows: questions }] : [],
    csvs: [],
    files: { count: 1, bytes: 1, ...(omitted.length ? { omitted } : {}) },
  });
};

describe("files on questions about past finances, in an export", () => {
  it("travel in the full copy, which has the questions", () => {
    expect(exportFileFilter("full", ["a", "b"])).toEqual({ folder: { _in: ["a", "b"] } });
    expect(archive("full", 2).files).toEqual({ count: 1, bytes: 1 });
  });

  it("stay out of the shareable copy, which says so", () => {
    expect(exportFileFilter("shareable", ["a"])).toEqual({ _and: [{ folder: { _in: ["a"] } }, NOT_PAST_QUESTION_FILE, NOT_LOAN_FILE, NOT_TRANSACTION_FILE, NOT_VENDOR_FILE] });
    const m = archive("shareable", 0);
    expect(m.files?.omitted).toEqual(["Files on questions about past finances", "Loan documents", "Documents on past payments", "Vendor proposals and contracts"]);
    expect(renderReadme(m)).toContain("Left out: Files on questions about past finances.");
    expect(renderReadme(m)).toContain("Left out: Loan documents.");
  });

  it("start with the id their question names them by; other files keep their names", () => {
    expect(exportFileBase({ id: "f-1", description: RECORD_FILE_MARKS.pastQuestion }, "check.pdf")).toBe("f-1-check.pdf");
    expect(exportFileBase({ id: "f-4", description: RECORD_FILE_MARKS.loan }, "note.pdf")).toBe("f-4-note.pdf");
    expect(exportFileBase({ id: "f-2", description: "record-opening" }, "bank.pdf")).toBe("bank.pdf");
    expect(exportFileBase({ id: "f-3" }, "rules.pdf")).toBe("rules.pdf");
  });

  it("are explained in the README only when there are questions", () => {
    expect(renderReadme(archive("full", 2))).toContain("data/past_questions.json.");
    expect(renderReadme(archive("full", 0))).not.toContain("starts with its id");
  });

  it("are chosen in the worker by the copy's tier", () => {
    const worker = readFileSync("scripts/data-export-worker.ts", "utf8");
    expect(worker).toContain("exportFileFilter(tier, ids)");
    expect(worker).toContain("collectFiles(rootId, tier)");
  });
});
