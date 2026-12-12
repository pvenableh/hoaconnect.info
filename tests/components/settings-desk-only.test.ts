/**
 * W12.2 (docs/plan-ux-rollout.md 2.8): the governing review, upload and audit
 * pages and Settings › Funds, Domains, Data and Connections read on a phone
 * through <AppDeskOnly>; the editor stays at the desk. Source-level: each file
 * branches on usePhoneLayout (never useMediaQuery), the phone branch renders
 * AppDeskOnly, and the editing UI sits under the desk branch.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");

/** [file, a marker of the desk's editing UI that must come after the phone branch] */
const PAGES: Array<[string, string]> = [
  ["app/pages/[slug]/governing/review/[document].vue", 'data-testid="governing-review-summary"'],
  ["app/pages/[slug]/governing/upload.vue", '<form v-else class="ios-card p-4 space-y-4"'],
  ["app/pages/[slug]/governing/audit.vue", '<ul v-else class="space-y-2" data-testid="governing-audit">'],
  ["app/components/pages/SettingsFundsPage.vue", 'data-testid="funds-list"'],
  ["app/components/pages/SettingsDomainsPage.vue", "<!-- Design-your-site CTA -->"],
  ["app/components/pages/SettingsDataPage.vue", "Export your data"],
  ["app/components/pages/SettingsConnectionsPage.vue", "<template v-else-if=\"view === 'connections'\">"],
];

describe.each(PAGES)("%s on a phone", (file, deskMarker) => {
  const src = read(file);
  const template = src.slice(src.indexOf("<template>"));

  it("branches on usePhoneLayout, not useMediaQuery", () => {
    expect(src).toMatch(/const phone = usePhoneLayout\(\);/);
    expect(src).not.toMatch(/useMediaQuery/);
  });

  it("renders AppDeskOnly under the phone branch, with a desk label", () => {
    expect(template).toMatch(/<AppDeskOnly\s+v-(?:else-)?if="phone"\s+label="[^"]+ on a computer"\s+hint="Open it on a computer to [^"]+"/);
  });

  it("keeps the editing UI in the desk branch, after the phone branch", () => {
    const phoneAt = template.indexOf("<AppDeskOnly");
    const closeAt = template.indexOf("</AppDeskOnly>");
    const deskAt = template.indexOf(deskMarker);
    expect(deskAt).toBeGreaterThan(closeAt);
    expect(closeAt).toBeGreaterThan(phoneAt);
    // The element right after the phone branch is its v-else (the desk).
    expect(template.slice(closeAt, closeAt + 200)).toMatch(/<[\w-]+[^>]*\sv-else(?:-if)?[=\s>]/);
  });

  it("keeps the page header visible on both", () => {
    expect(template.indexOf("<AppPageHeader")).toBeGreaterThan(-1);
    expect(template.indexOf("<AppPageHeader")).toBeLessThan(template.indexOf("<AppDeskOnly"));
  });

  it("adds no raw button or hex colour in the phone branch", () => {
    const branch = template.slice(template.indexOf("<AppDeskOnly"), template.indexOf("</AppDeskOnly>"));
    expect(branch).not.toMatch(/<button[\s>]/);
    expect(branch).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
