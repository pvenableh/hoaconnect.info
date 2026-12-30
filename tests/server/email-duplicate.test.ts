/**
 * POST /api/email/:id/duplicate: a copy is always a draft. Content, design,
 * attachments and audience settings carry over; status, schedule, recurrence,
 * counters, run keys and recipient rows do not. Sends nothing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";
import { MemoryDirectus } from "./support/memory-directus";

const h = vi.hoisted(() => ({ gate: null as null | Error, canvas: true }));

vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);
vi.mock("#core/server/utils/email-compliance", () => ({ emailComplianceSchema: async () => ({ members: true, emailClass: true }) }));
vi.mock("#core/server/utils/email-canvas", () => ({ CANVAS_FIELD: "builder_canvas", hasCanvasField: async () => h.canvas }));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.message), e));

const duplicate = (await import("#core/server/api/email/[id]/duplicate.post")).default as (e: H3Event) => Promise<any>;

const ORG = "org-lenox";
let db: MemoryDirectus;
let emailId: string;

beforeEach(() => {
  h.gate = null;
  h.canvas = true;
  emailId = "email-sent";
  db = new MemoryDirectus();
  db.seed("hoa_emails", [
    {
      id: "email-sent",
      organization: ORG,
      status: "sent",
      subject: "Pool closing",
      content: "<mjml>x</mjml>",
      email_type: "newsletter",
      content_mode: "mjml",
      greeting: "Hi {{first_name}},",
      salutation: "Thanks",
      include_board_footer: false,
      header_text: "Header",
      footer_image: "img-1",
      email_class: "community",
      builder_canvas: { version: 1, blocks: [{ id: "b1" }] },
      attachments: [{ directus_files_id: { id: "file-pdf" } }, { directus_files_id: "file-doc" }],
      recipient_filter: "custom",
      recipient_ids: ["m-ann", "m-bo"],
      visibility: "public",
      cc: ["@board"],
      bcc: ["a@b.co"],
      scheduled_at: "2026-12-01T10:00:00Z",
      next_run_at: "2026-12-08T10:00:00Z",
      sent_at: "2026-12-01T10:01:00Z",
      recurrence_rule: "weekly",
      recipient_count: 40,
      delivered_count: 38,
      failed_count: 2,
      send_run_key: "m:run-9",
      web_slug: "pool-closing",
    },
  ]);
  db.seed("hoa_email_recipients", [{ id: "r1", email: "email-sent", member: "m-ann", status: "sent" }]);
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "u-oscar" } }));
  vi.stubGlobal("getRouterParam", () => emailId);
  vi.stubGlobal("getTypedDirectus", () => db);
  vi.stubGlobal("requireAreaWork", async () => {
    if (h.gate) throw h.gate;
  });
});

const copyOf = (id: string) => db.one("hoa_emails", id)!;

describe("duplicate an email", () => {
  it("copies content, attachments and audience settings, and none of the send state", async () => {
    const before = JSON.stringify(db.all("hoa_email_recipients"));
    const { draftId } = await duplicate({} as H3Event);
    const copy = copyOf(draftId);

    expect(copy).toMatchObject({
      organization: ORG,
      subject: "Copy of Pool closing",
      content: "<mjml>x</mjml>",
      email_type: "newsletter",
      content_mode: "mjml",
      greeting: "Hi {{first_name}},",
      salutation: "Thanks",
      include_board_footer: false,
      header_text: "Header",
      footer_image: "img-1",
      email_class: "community",
      builder_canvas: { version: 1, blocks: [{ id: "b1" }] },
      attachments: [{ directus_files_id: "file-pdf" }, { directus_files_id: "file-doc" }],
      recipient_filter: "custom",
      recipient_ids: ["m-ann", "m-bo"],
      visibility: "public",
      cc: ["@board"],
      bcc: ["a@b.co"],
      status: "draft",
      scheduled_at: null,
      next_run_at: null,
      recurrence_rule: "none",
    });
    for (const k of ["sent_at", "recipient_count", "delivered_count", "failed_count", "send_run_key"]) {
      expect(copy[k] ?? null).toBeNull();
    }
    expect(copy.web_slug).not.toBe("pool-closing");
    // The original and its recipient rows are untouched; the copy has none.
    expect(copyOf("email-sent")).toMatchObject({ status: "sent", delivered_count: 38 });
    expect(JSON.stringify(db.all("hoa_email_recipients"))).toBe(before);
    expect(db.all("hoa_email_recipients").filter((r) => r.email === draftId)).toHaveLength(0);
  });

  it("authors the copy as the caller", async () => {
    const { draftId } = await duplicate({} as H3Event);
    expect(copyOf(draftId).user_created).toBe("u-oscar");
  });

  it("works on a draft and a scheduled email, and doubles the prefix never", async () => {
    copyOf("email-sent").status = "scheduled";
    const a = await duplicate({} as H3Event);
    emailId = a.draftId;
    const b = await duplicate({} as H3Event);
    expect(copyOf(b.draftId).subject).toBe("Copy of Pool closing");
    expect(copyOf(b.draftId).status).toBe("draft");
  });

  it("tolerates the canvas field being absent", async () => {
    h.canvas = false;
    const { draftId } = await duplicate({} as H3Event);
    expect(copyOf(draftId)).not.toHaveProperty("builder_canvas");
    expect(copyOf(draftId).content).toBe("<mjml>x</mjml>");
  });

  it("answers the gate's refusal and writes nothing; 404 for an email that doesn't exist", async () => {
    h.gate = Object.assign(new Error("Forbidden"), { statusCode: 403 });
    await expect(duplicate({} as H3Event)).rejects.toMatchObject({ statusCode: 403 });
    expect(db.all("hoa_emails")).toHaveLength(1);
    h.gate = null;
    emailId = "nope";
    await expect(duplicate({} as H3Event)).rejects.toMatchObject({ statusCode: 404 });
  });
});
