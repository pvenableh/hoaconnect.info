/** The missing-papers schema script against an in-memory Directus. */
import { describe, it, expect } from "vitest";
import { runMeetingPaperFields, type MeetingPaperFieldsApi } from "../../scripts/lib/meeting-paper-fields";

function fake(extra: Record<string, any[]> = {}) {
  const fields: Record<string, any[]> = {
    hoa_meetings: [{ field: "id", type: "uuid" }, ...(extra.hoa_meetings ?? [])],
    hoa_meetings_files: [{ field: "id", type: "uuid" }, ...(extra.hoa_meetings_files ?? [])],
  };
  const writes: string[] = [];
  const api: MeetingPaperFieldsApi = async (path, init = {}) => {
    const c = path.replace("/fields/", "");
    if (init.method !== "POST") return fields[c];
    writes.push(path);
    if (fields[c]) fields[c]!.push(init.body);
    return null;
  };
  return { api, writes, fields };
}
const run = (api: MeetingPaperFieldsApi, apply: boolean) => runMeetingPaperFields({ api, apply, log: () => {} });

describe("add-meeting-paper-fields", () => {
  it("a dry run names three fields and writes nothing", async () => {
    const f = fake();
    expect(await run(f.api, false)).toHaveLength(3);
    expect(f.writes).toEqual([]);
  });
  it("one apply makes them, a second finds nothing to do", async () => {
    const f = fake();
    await run(f.api, true);
    expect(f.writes).toEqual(["/fields/hoa_meetings_files", "/fields/hoa_meetings", "/fields/hoa_meetings", "/utils/cache/clear"]);
    f.writes.length = 0;
    expect(await run(f.api, true)).toEqual([]);
    expect(f.writes).toEqual([]);
  });
  it("stops before any write when a field is there as another type", async () => {
    const f = fake({ hoa_meetings: [{ field: "minutes_unavailable", type: "string" }] });
    await expect(run(f.api, true)).rejects.toThrow("nothing written");
    expect(f.writes).toEqual([]);
  });
});
