/**
 * POST /api/email/save from the composer's autosave, and the builder's canvas:
 * an autosave writes drafts only, never their status or schedule, and the
 * canvas is stored once `builder_canvas` exists and ignored until then.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const ops: any[] = [];
let stored: Record<string, any> | null = null;
let fields: string[] = [];

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query: any) => ({ op: "readItem", collection, id, query }),
  readItems: (collection: string, query: any) => ({ op: "readItems", collection, query }),
  createItem: (collection: string, data: any) => ({ op: "createItem", collection, data }),
  updateItem: (collection: string, id: string, data: any) => ({ op: "updateItem", collection, id, data }),
  readFieldsByCollection: (collection: string) => ({ op: "readFields", collection }),
}));
vi.mock("#core/server/utils/org-files", () => ({ assertEmailFilesInOrg: async () => {} }));

let body: Record<string, unknown> = {};
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.message), e));
vi.stubGlobal("requireUserSession", async () => ({ user: { id: "u1" } }));
vi.stubGlobal("getUserSession", async () => ({ user: null }));
vi.stubGlobal("requireAreaWork", async () => {});
vi.stubGlobal("readBody", async () => body);
vi.stubGlobal("useRuntimeConfig", () => ({ directus: { url: "https://d.test" } }));
vi.stubGlobal("buildUniqueWebSlug", (s: string) => s.toLowerCase());
vi.stubGlobal("getTypedDirectus", () => ({
  request: async (op: any) => {
    ops.push(op);
    if (op.op === "readFields") return fields.map((field) => ({ field }));
    if (op.op === "readItem") return stored;
    if (op.op === "readItems") return [];
    return { id: op.id ?? "new", status: "draft", ...op.data };
  },
}));

const { default: save } = (await import("#core/server/api/email/save.post")) as any;
const { _resetCanvasFieldCache } = await import("#core/server/utils/email-canvas");

const canvas = {
  version: 1,
  backgroundColor: "#fff",
  blocks: [{ block: { id: "b1", name: "Hero", mjml_source: "<mj-text/>" }, variables: { a: "1" } }],
};
const base = { organizationId: "org", subject: "Pool", content: "<mjml/>", emailType: "basic", contentMode: "mjml" };
const written = (op: string) => ops.find((o) => o.op === op && o.collection === "hoa_emails")?.data;

beforeEach(() => {
  ops.length = 0;
  fields = [];
  stored = null;
  _resetCanvasFieldCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("autosave", () => {
  it("stores an unfinished new draft, with no slug from a half-typed subject", async () => {
    body = { ...base, subject: "", content: "", autosave: true, status: "scheduled" };
    await save({});
    expect(written("createItem")).toMatchObject({ subject: "Untitled email", content: "", status: "draft", web_slug: null });
  });

  it("still refuses an unfinished email from the buttons", async () => {
    body = { ...base, content: "" };
    await expect(save({})).rejects.toMatchObject({ statusCode: 400 });
  });

  it.each(["scheduled", "sending", "paused", "sent", "failed"])("writes nothing to an email that is %s", async (status) => {
    stored = { id: "e1", organization: "org", status };
    body = { ...base, emailId: "e1", autosave: true };
    await expect(save({})).rejects.toMatchObject({ statusCode: 409, data: { code: "not_a_draft" } });
    expect(written("updateItem")).toBeUndefined();
  });

  it("leaves the status, schedule, slug, footer photo and unchanged attachments alone", async () => {
    stored = {
      id: "e1",
      organization: "org",
      status: "draft",
      web_slug: "pool",
      attachments: [{ directus_files_id: "f2" }, { directus_files_id: "f1" }],
    };
    body = { ...base, emailId: "e1", autosave: true, attachmentIds: ["f1", "f2"] };
    await save({});
    const data = written("updateItem");
    expect(data).toMatchObject({ subject: "Pool", content: "<mjml/>" });
    for (const key of [
      "status",
      "scheduled_at",
      "next_run_at",
      "recurrence_rule",
      "recurrence_timezone",
      "web_slug",
      "footer_image",
      "attachments",
    ]) {
      expect(data).not.toHaveProperty(key);
    }
  });

  it("writes attachments when they changed", async () => {
    stored = { id: "e1", organization: "org", status: "draft", attachments: [{ directus_files_id: "f1" }] };
    body = { ...base, emailId: "e1", autosave: true };
    await save({});
    expect(written("updateItem").attachments).toEqual([]);
  });
});

describe("the builder's canvas", () => {
  it("is left out until the field exists", async () => {
    body = { ...base, canvas };
    await save({});
    expect(written("createItem")).not.toHaveProperty("builder_canvas");
  });

  it("is stored once it does, and cleared when the content no longer comes from it", async () => {
    fields = ["builder_canvas"];
    body = { ...base, canvas };
    await save({});
    expect(written("createItem").builder_canvas).toMatchObject({ version: 1, blocks: [{ block: { id: "b1" }, variables: { a: "1" } }] });
    for (const b of [{ ...base }, { ...base, contentMode: "visual", canvas }, { ...base, canvas: { junk: true } }]) {
      ops.length = 0;
      body = b;
      await save({});
      expect(written("createItem").builder_canvas).toBeNull();
    }
  });
});
