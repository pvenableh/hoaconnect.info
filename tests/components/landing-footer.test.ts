import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import LandingFooter from "~/components/Org/Landing/LandingFooter.vue";

const org = { name: "Harborview", street_address: "1 Pier Rd", city: "Miami", state: "FL", zip: "33139", phone: "555-0100", modules: {}, show_board: false };
const draw = (props: Record<string, unknown> = {}) =>
  mount(LandingFooter as any, {
    props: { organization: org, slug: "demo", ...props },
    global: { stubs: { NuxtLink: { props: ["to"], template: '<a :href="to"><slot /></a>' } } },
  });
const links = (w: ReturnType<typeof draw>) =>
  Object.fromEntries(w.findAll("nav a").map((a) => [a.text(), a.attributes("href")]));

describe("the public site's footer", () => {
  it("offers a visitor Home and Login, and no member page", () => {
    expect(links(draw())).toEqual({ Home: "/demo", Login: "/auth/login" });
  });
  it("offers a member My portal in Login's place", () => {
    expect(links(draw({ user: { id: "u" }, member: true }))).toEqual({ Home: "/demo", "My portal": "/dashboard" });
  });
  it("offers someone signed in who is not a member Request access", () => {
    expect(links(draw({ user: { id: "u" } }))).toEqual({ Home: "/demo", "Request access": "/demo/request-join" });
  });
  it("lists the public pages on the site menu", () => {
    const w = draw({ organization: { ...org, page_menu: [{ slug: "pool", title: "Pool rules" }] } });
    expect(links(w)).toMatchObject({ "Pool rules": "/demo/p/pool", Login: "/auth/login" });
  });
  it("signs the copyright with the legal name, or the community's name without one", () => {
    expect(draw({ organization: { ...org, legal_name: "Harborview Lofts Association, Inc." } }).text()).toContain("Harborview Lofts Association, Inc.");
    expect(draw().find(".landing-footer__copyright").text()).toContain("Harborview");
  });
  it("names the management company only when the admin features it", () => {
    expect(draw().text()).not.toContain("Managed by");
    expect(draw({ pm: { company: "Pier Management", website: "pier.example" } }).text()).toContain("Managed by Pier Management");
  });
  it("shows the community's phone line in place of its phone when the answer carries one", () => {
    const w = draw({ organization: { ...org, phone_line_number: "+15105550142" } });
    const a = w.find(".landing-footer__contact a");
    expect(a.text()).toBe("(510) 555-0142");
    expect(a.attributes("href")).toBe("tel:+15105550142");
    expect(w.text()).not.toContain("555-0100");
  });
  it("keeps its own phone when there is no phone line", () => {
    expect(draw({ organization: { ...org, phone_line_number: null } }).text()).toContain("555-0100");
  });
});

describe("the footer's credit", () => {
  it("says powered by HOA Connect unless the residents section above already does", () => {
    expect(draw().find(".landing-footer__powered").exists()).toBe(true);
    expect(draw({ credit: false }).find(".landing-footer__powered").exists()).toBe(false);
  });
});
