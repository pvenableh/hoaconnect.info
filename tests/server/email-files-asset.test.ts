/**
 * An email's attachment through the asset proxy (email-file-access.ts): it
 * opens for whoever may open the email. Belonging to the community is no
 * longer enough. An old attachment that no record names is found by the link
 * in the email's text, and only in the community's Email attachments folder.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

vi.mock("@directus/sdk", () => ({
  readFile: (id: string) => ({ collection: "directus_files", id }),
  readFolder: (id: string) => ({ collection: "directus_folders", id }),
  readItems: (collection: string, query: any) => ({ collection, query }),
}));
for (const [path, name] of [
  ["governing-sources", "mayOpenGoverningSourceFile"],
  ["lease-documents", "mayOpenLeaseDocument"],
  ["expense-receipts", "mayOpenExpenseReceipt"],
  ["meeting-access", "mayOpenMeetingFile"],
] as const) {
  vi.doMock(`#core/server/utils/${path}`, async () => ({ [name]: async () => null }));
}
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: async (_e: unknown, f: { id: string }) => ({ streamed: f.id }) }));

const ORG = "org-a";
const id = (n: number) => `aaaaaaaa-0000-4000-8000-00000000000${n}`;
const F = { notice: id(1), linked: id(2), draft: id(3), elsewhere: id(4), unlinked: id(5), library: id(6) };
const FOLDER: Record<string, string | null> = { [F.linked]: "f-email", [F.unlinked]: "f-email", [F.elsewhere]: "f-other" };
const row = (over: Record<string, unknown>) => ({ status: "sent", organization: ORG, visibility: "private", recipient_filter: "all", recipient_ids: null, content: "", ...over });
const EMAILS = [
  row({ id: "e-notice", files: [F.notice, F.library] }),
  row({ id: "e-old", content: `<a href="/assets/${F.linked}">x</a><a href="/assets/${F.elsewhere}">y</a>` }),
  row({ id: "e-draft", status: "draft", files: [F.draft] }),
] as any[];

/** Every caller is a member of the community; only m-1 was sent the emails. */
const who = { member: "m-1", staff: false };
let failLinks = false;
let asset: (e: any) => Promise<any>;
let current = "";
const open = (file: string) => {
  current = file;
  return asset({});
};
const served = (file: string) => expect(open(file), file).resolves.toEqual({ streamed: file });
const refused = (file: string) => expect(open(file), file).rejects.toMatchObject({ statusCode: 403 });

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage ?? o.message), o));
  vi.stubGlobal("getRouterParam", () => current);
  vi.stubGlobal("getUserSession", async () => ({ user: { id: "u" } }));
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "u" } }));
  vi.stubGlobal("requireAreaWork", async (_e: unknown, org: string, area: string) => {
    if (!who.staff || org !== ORG || area !== "communications") throw Object.assign(new Error("403"), { statusCode: 403 });
  });
  vi.stubGlobal("checkMembership", async () => ({ isMember: true }));
  vi.stubGlobal("checkAdminAccess", async () => ({ isAdmin: false }));
  vi.stubGlobal("isDataExportArchive", async () => false);
  vi.stubGlobal("isOnlyOnUnpublishedDocuments", async () => false);
  vi.stubGlobal("mayOpenDraftDocument", async () => false);
  vi.stubGlobal("fileOwnerOrgIds", async (file: string, opts: { except?: string[] }) => {
    expect(opts.except).toContain("hoa_emails_files");
    return new Set(file === F.library ? [ORG] : []);
  });
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      const f = op.query?.filter;
      switch (op.collection) {
        case "directus_files": return { id: op.id, type: "application/pdf", description: null, folder: FOLDER[op.id] ?? null };
        case "directus_folders": return { name: op.id === "f-email" ? "Email attachments" : "Other", parent: "f-root" };
        case "hoa_organizations": return [{ id: ORG }];
        case "hoa_members": return [{ id: who.member }];
        case "hoa_emails_files":
          if (failLinks) throw new Error("down");
          return EMAILS.filter((e) => e.files?.includes(f.directus_files_id._eq)).map((e) => ({ hoa_emails_id: e }));
        case "hoa_emails": return EMAILS.filter((e) => e.organization === f.organization._eq && e.content.includes(f.content._contains));
        case "hoa_email_recipients": return !f.member || f.member._in.includes("m-1") ? [{ id: "r" }] : [];
        default: return [];
      }
    },
  }));
  asset = (await import("#core/server/api/directus/assets/[id].get")).default as any;
});

beforeEach(() => {
  Object.assign(who, { member: "m-1", staff: false });
  failLinks = false;
});

describe("an email's attachment through the asset proxy", () => {
  it("opens for a member the email was sent to, by its record or by the link in an old one", async () => {
    await served(F.notice);
    await served(F.linked);
  });

  it("is refused to a neighbour the email was not sent to", async () => {
    who.member = "m-2";
    await refused(F.notice);
    await refused(F.linked);
  });

  it("opens for communications staff; a draft's, and one no email links, for them alone", async () => {
    for (const f of [F.draft, F.unlinked]) await refused(f);
    Object.assign(who, { member: "m-2", staff: true });
    for (const f of [F.notice, F.linked, F.draft, F.unlinked]) await served(f);
  });

  it("a link in an email opens nothing outside the Email attachments folder", async () => {
    who.staff = true;
    await refused(F.elsewhere);
  });

  it("a file also filed in the library stays the community's", async () => {
    who.member = "m-2";
    await served(F.library);
  });

  it("a failed lookup opens nothing", async () => {
    failLinks = true;
    await refused(F.notice);
  });
});
