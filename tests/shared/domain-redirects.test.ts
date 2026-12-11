// Old links on a custom domain: matching, safety (never an open redirect),
// the asset host's file list, and the 1033 map against the legacy page census.
import { describe, it, expect } from "vitest";
import { assetRedirectPath, documentRedirectPath, isEmailWebPath,
  isFileOpenPath, isSafeTarget, matchRedirect, parseRedirects } from "#core/shared/domains/redirects";
import { build1033Paths, WRITTEN_PAGES } from "../../scripts/migrate-1033/redirect-map";

const ID = "0a1b2c3d-1111-2222-3333-444455556666";
const map = parseRedirects({
  paths: {
    "/Corporation/": "/c/governing",
    "/units/*": "/units",
    "/rules": "/c/rules",
    "/rules/*": "/c/rules",
    "/rules/pets/*": "/c/pets",
  },
})!;

describe("matchRedirect", () => {
  it("ignores case and a trailing slash, and keeps the query", () => {
    expect(matchRedirect("/CORPORATION/", map)).toBe("/c/governing");
    expect(matchRedirect("/corporation?utm=a&b=1", map)).toBe("/c/governing?utm=a&b=1");
  });

  it("takes an exact match, then the longest prefix", () => {
    expect(matchRedirect("/rules", map)).toBe("/c/rules");
    expect(matchRedirect("/rules/garage", map)).toBe("/c/rules");
    expect(matchRedirect("/rules/pets/dogs", map)).toBe("/c/pets");
    expect(matchRedirect("/units/302", map)).toBe("/units");
  });

  it("leaves unmatched paths alone, including a prefix's own root", () => {
    expect(matchRedirect("/units", map)).toBeNull();
    expect(matchRedirect("/", map)).toBeNull();
    expect(matchRedirect("/constructor", map)).toBeNull();
    expect(matchRedirect("/rules", null)).toBeNull();
  });

  it("never redirects a path to itself", () => {
    expect(matchRedirect("/units/x", parseRedirects({ paths: { "/units/*": "/units/x" } }))).toBeNull();
  });

  it("matches an encoded request against a plain key", () => {
    expect(matchRedirect("/a%20b", parseRedirects({ paths: { "/a b": "/c" } }))).toBe("/c");
  });
});

describe("unsafe or malformed maps", () => {
  it.each(["//evil.com", "https://evil.com", "evil.com", "/\\evil.com", "/\t/evil.com", "javascript:alert(1)", "", 4, null])(
    "rejects the target %j",
    (target) => {
      expect(isSafeTarget(target)).toBe(false);
      expect(parseRedirects({ paths: { "/a": target } })).toBeNull();
    }
  );

  it("ignores junk", () => {
    expect(parseRedirects(null)).toBeNull();
    expect(parseRedirects("x")).toBeNull();
    expect(parseRedirects({ paths: ["/a"], asset_hosts: "x" })).toBeNull();
    expect(parseRedirects({ paths: { "no-slash": "/a" }, assets: [1, "nope"] })).toBeNull();
  });
});

describe("documents", () => {
  const OTHER = "ffffffff-1111-2222-3333-444455556666";
  const redirects = parseRedirects({ asset_hosts: ["a.old.com"], assets: [ID], documents: [ID.toUpperCase(), OTHER] })!;

  it("keeps only listed assets, and opens them in the app", () => {
    expect(redirects.documents).toEqual([ID]);
    expect(documentRedirectPath(`/assets/${ID}?key=small`, redirects)).toBe(`/files/${ID}`);
    expect(documentRedirectPath(`/assets/${OTHER}`, redirects)).toBeNull();
  });

  it("is absent from an older map", () => {
    const old = parseRedirects({ asset_hosts: ["a.old.com"], assets: [ID] })!;
    expect(old).not.toHaveProperty("documents");
    expect(documentRedirectPath(`/assets/${ID}`, old)).toBeNull();
  });

  it("only follows a file path after sign-in", () => {
    expect(isFileOpenPath(`/files/${ID}`)).toBe(true);
    for (const bad of ["//evil.test", "/files/x", `/files/${ID}/../x`, "https://evil.test", undefined]) {
      expect(isFileOpenPath(bad)).toBe(false);
    }
  });
});

describe("assetRedirectPath", () => {
  const redirects = parseRedirects({ asset_hosts: ["Admin.old.com"], assets: [ID.toUpperCase()] })!;

  it("sends a listed id on, with or without a filename", () => {
    expect(assetRedirectPath(`/assets/${ID}`, redirects)).toBe(`/assets/${ID}`);
    expect(assetRedirectPath(`/assets/${ID}/photo.jpg`, redirects)).toBe(`/assets/${ID}`);
  });

  it("keeps sizing params, maps presets and drops everything else", () => {
    expect(assetRedirectPath(`/assets/${ID}?width=20&height=10&fit=cover&quality=80&access_token=x&download=1`, redirects)).toBe(
      `/assets/${ID}?width=20&height=10&fit=cover&quality=80`
    );
    expect(assetRedirectPath(`/assets/${ID}?key=small`, redirects)).toBe(`/assets/${ID}?width=400`);
    expect(assetRedirectPath(`/assets/${ID}?key=medium`, redirects)).toBe(`/assets/${ID}?width=800`);
    expect(assetRedirectPath(`/assets/${ID}?key=large`, redirects)).toBe(`/assets/${ID}?width=1600`);
  });

  it("refuses unlisted ids and other paths", () => {
    expect(assetRedirectPath("/assets/ffffffff-1111-2222-3333-444455556666", redirects)).toBeNull();
    expect(assetRedirectPath("/items/people", redirects)).toBeNull();
    expect(assetRedirectPath(`/assets/${ID}/../../items`, redirects)).toBeNull();
  });
});

describe("the 1033 map", () => {
  const paths = build1033Paths({
    slug: "1033-lenox",
    announcements: [{ url: "x", target: "web-slug" }],
    presentations: [{ url: "x", id: "deck" }],
    publishedPages: new Set(Object.values(WRITTEN_PAGES)),
  });
  const redirects = parseRedirects({ paths })!;

  it("is accepted whole by the rules", () => {
    expect(Object.keys(redirects.paths)).toHaveLength(Object.keys(paths).length);
  });

  // Every page in the census (spec §1.1), `x` standing in for a parameter.
  const census = `/2024-budget-surplus /access-control /account /admin/analytics /admin/analytics/setup /admin/announcements
    /admin/approvals /admin/documents /admin/email-activity /admin/email/compose /admin/financial-directions
    /admin/financial-documents /admin/ideas /admin /admin/invite /admin/meetings /admin/notices /admin/permissions
    /admin/polls /admin/projects /admin/projects/x /admin/requests/x /admin/requests /admin/tasks /admin/units /admin/users
    /announcements/email/x /announcements /auth/logout /auth/password-reset /auth/signin /auth/user-invite /board-meetings
    /channels /community-ideas /corporation /dashboard /documents /door-numbers /doorbell-cameras /elevator-interiors
    /exterior-floor-colors /feed /financials/budget-management /financials/budget /financials/dashboard-v2
    /financials/financial-analysis /financials/import-center /financials/import-one /financials/import-two
    /financials/import /financials/index-old /financials /financials/monthly-report/x /financials/reconciliation
    /financials/reports /financials/simple /financials/vendor-management /financials/yearly-reconciliation /index-landing /
    /intro /meetings /my-finances /paint-railings /parking-garage /pending /presentations/x /projects/x /projects /request
    /requests/x /requests /requests/inquiry /requests/new /requests/question /rules-regulations/garbage-room
    /rules-regulations /rules-regulations/rentals /security /storage-lockers /tasks/x /tasks /units/x /volunteer /welcome`.split(
    /\s+/
  );
  // The app answers these itself on a custom domain.
  const appRoutes = new Set(["/", "/account", "/dashboard", "/admin"]);

  it.each(census)("answers %s", (path) => {
    expect(appRoutes.has(path) || matchRedirect(path, redirects) !== null).toBe(true);
  });

  it("sends a draft page's path to the community home", () => {
    const draft = build1033Paths({ slug: "1033-lenox", announcements: [], presentations: [], publishedPages: new Set() });
    expect(draft["/welcome"]).toBe("/1033-lenox");
  });
});

describe("isEmailWebPath", () => {
  it("follows an email's own page and nothing else", () => {
    for (const ok of ["/1033-lenox/announcements/email/pool-hours", "/announcements/email/00000000-0000-4000-8000-000000000001"]) expect(isEmailWebPath(ok)).toBe(true);
    for (const bad of ["//evil.test/announcements/email/x", "https://evil.test/announcements/email/x", "/a/b/announcements/email/x", "/a/announcements/email/", "/a/announcements/email/../x", "/a/announcements/email/x?y=1", "/dashboard", null, ["/a/announcements/email/x"]])
      expect(isEmailWebPath(bad), String(bad)).toBe(false);
  });
});
