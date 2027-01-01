import { readFileSync } from "node:fs";
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import CommunityUnread from "../../app/components/App/CommunityUnread.vue";

const show = (over: object = {}) =>
  mount(CommunityUnread, {
    props: { signedIn: true, hasCommunity: false, failures: 2, ...over },
    global: { stubs: { Button: { template: "<button><slot /></button>" } } },
  });

describe("the notice when the person's communities could not be read", () => {
  it("says the page is empty because of that, and offers another try", async () => {
    const w = show();
    expect(w.get("[role=alert]").text()).toContain("Nothing has been lost");
    await w.get("button").trigger("click");
    expect(w.emitted("retry")).toHaveLength(1);
  });

  it.each([
    ["the community is known", { hasCommunity: true }],
    ["nobody is signed in", { signedIn: false }],
    ["one retry is still to come", { failures: 1 }],
    ["no read failed: an account with no access here", { failures: 0 }],
  ])("stays away when %s", (_when, over) => expect(show(over).find("[role=alert]").exists()).toBe(false));

  it("is in the workspace layout, for a page under a community's address", () => {
    expect(readFileSync("app/layouts/auth.vue", "utf8")).toMatch(/<AppCommunityUnread\s+v-if="route\.params\.slug"[\s\S]*?:failures="readFailures"[\s\S]*?@retry="refreshMemberships\(\)"/);
  });
});
