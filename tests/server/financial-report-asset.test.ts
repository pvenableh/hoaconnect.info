/**
 * A report's PDF through the asset proxy (docs/spec-finance-levels.md §3, §4):
 * a published owners report opens to every member of its community; a draft, a
 * withdrawn report and a board report open to an admin, a board seat and a
 * manager with Documents only; another community's member and a non-member are
 * refused; a marked file no report names opens to no one.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ev, readSpec, RELATIONS } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());
vi.mock("#core/server/utils/governing-sources", () => ({ mayOpenGoverningSourceFile: async () => null }));
vi.mock("#core/server/utils/thread-files", () => ({ mayOpenThreadFile: async () => false, opensInBrowser: () => true }));
vi.mock("#core/server/utils/lease-documents", () => ({ mayOpenLeaseDocument: async () => null }));
vi.mock("#core/server/utils/expense-receipts", () => ({ mayOpenExpenseReceipt: async () => null }));
vi.mock("#core/server/utils/presentation-access", () => ({ mayOpenPresentationSlide: async () => null }));
vi.mock("#core/server/utils/meeting-audience", () => ({ mayOpenMeetingFile: async () => null }));
vi.mock("#core/server/utils/decision-files", () => ({ mayOpenDecisionFile: async () => null }));
vi.mock("#core/server/utils/idea-files", () => ({ mayOpenIdeaFile: async () => null }));
vi.mock("#core/server/utils/space-files", () => ({ mayOpenSpaceMapFile: async () => null }));
vi.mock("#core/server/utils/page-files", () => ({ mayOpenPageFile: async () => null }));
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: async (_e: unknown, f: { id: string }) => ({ streamed: f.id }) }));

const ORG = "org-1";
const OTHER = "org-2";
const ROLE_ADMIN = "role-admin";
const ROLE_PM = "role-pm";
const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const F = { owners: UUID(1), board: UUID(2), draft: UUID(3), withdrawn: UUID(4), unnamed: UUID(5), theirs: UUID(6) };

Object.assign(RELATIONS, { hoa_financial_reports: { organization: "hoa_organizations" } });

const WHO = {
  admin: { userId: "uA", role: ROLE_ADMIN, term: false },
  board: { userId: "uB", role: null, term: true },
  docs: { userId: "uD", role: ROLE_PM, term: false, grants: { documents: true } },
  noDocs: { userId: "uN", role: ROLE_PM, term: false, grants: { projects: true } },
  owner: { userId: "uO", role: null, term: false },
  pending: { userId: "uP", role: null, term: false, status: "pending" },
  outsider: { userId: "uX", role: null, term: false, none: true },
} as Record<string, any>;

const state: any = { who: "admin", db: {} };

const rep = (file: string, extra: Record<string, unknown>) => ({ id: `r-${file}`, organization: ORG, file, status: "published", audience: "owners", ...extra });

function seed() {
  const members = Object.entries(WHO)
    .filter(([, w]) => !w.none)
    .map(([k, w]) => ({
      id: `m-${k}`, user: w.userId, organization: ORG, status: w.status ?? "active", role: w.role, first_name: k, last_name: "P",
      email: null, manager_permissions: w.grants ?? null,
      board_member_terms: w.term ? [{ title: "director", status: "published", term_start: null, term_end: null }] : [],
    }));
  return {
    hoa_members: members,
    hoa_financial_reports: [
      rep(F.owners, {}),
      rep(F.board, { audience: "board" }),
      rep(F.draft, { status: "draft" }),
      rep(F.withdrawn, { status: "withdrawn" }),
      rep(F.theirs, { organization: OTHER }),
    ],
  } as Record<string, any[]>;
}

const markOf: Record<string, string> = {};
let asset: (e: any) => Promise<any>;
const open = (id: string) => asset(ev({ params: { id } }));
const ok = (id: string) => expect(open(id)).resolves.toEqual({ streamed: id });
const refused = (id: string) => expect(open(id)).rejects.toMatchObject({ statusCode: 403 });

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("getRouterParam", (e: any, n: string) => e.__params[n]);
  vi.stubGlobal("requireUserSession", async () => {
    if (state.who === "nobody") throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { user: { id: WHO[state.who].userId } };
  });
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => ({ id: op.id, type: "application/pdf", filename_download: "r.pdf", description: markOf[op.id] ?? "record-financial-report" }),
  }));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) =>
    Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, readSpec(state.db, s)])));
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === ROLE_ADMIN);
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === ROLE_PM);
  const access = await import("#core/server/utils/money-access");
  vi.stubGlobal("orgHatsFrom", access.orgHatsFrom);
  const approvals = await import("#core/server/utils/money-approvals");
  vi.stubGlobal("orgMembersSpec", approvals.orgMembersSpec);
  vi.stubGlobal("seatsOfMembers", approvals.seatsOfMembers);
  vi.stubGlobal("fileOwnerOrgIds", async () => new Set<string>());
  vi.stubGlobal("isDataExportArchive", async () => false);
  asset = (await import("#core/server/api/directus/assets/[id].get")).default as any;
});

beforeEach(() => {
  state.who = "admin";
  state.db = seed();
});

describe("a report's PDF through the asset proxy", () => {
  it("needs a session", async () => {
    state.who = "nobody";
    await expect(open(F.owners)).rejects.toMatchObject({ statusCode: 401 });
  });

  it("a published owners report opens to every member, tenants and plain managers included", async () => {
    for (const w of ["owner", "noDocs", "board", "docs", "admin"]) {
      state.who = w;
      await ok(F.owners);
    }
  });

  it("a board report's file is refused to a member and opens to the books' readers", async () => {
    state.who = "owner";
    await refused(F.board);
    state.who = "noDocs";
    await refused(F.board);
    for (const w of ["admin", "board", "docs"]) {
      state.who = w;
      await ok(F.board);
    }
  });

  it("a draft and a withdrawn report are for the books' readers only", async () => {
    for (const id of [F.draft, F.withdrawn]) {
      state.who = "owner";
      await refused(id);
      for (const w of ["admin", "board", "docs"]) {
        state.who = w;
        await ok(id);
      }
    }
  });

  it("a non-member and a pending member are refused even a published owners report", async () => {
    for (const w of ["outsider", "pending"]) {
      state.who = w;
      await refused(F.owners);
    }
  });

  it("another community's report is not ours to open, and ours is not theirs", async () => {
    state.who = "admin";
    await refused(F.theirs);
  });

  it("a marked file no report names is served to no one", async () => {
    state.who = "admin";
    await refused(F.unnamed);
  });
});
