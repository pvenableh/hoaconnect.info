import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import LandingFooter from "~/components/Org/Landing/LandingFooter.vue";

const org = { name: "Harborview", street_address: "1 Pier Rd", city: "Miami", state: "FL", zip: "33139", phone: "555-0100", modules: {} };
const draw = (props: Record<string, unknown> = {}) =>
  mount(LandingFooter as any, {
    props: { organization: org, slug: "demo", ...props },
    global: { stubs: { NuxtLink: { props: ["to"], template: '<a :href="to"><slot /></a>' } } },
  });
const links = (w: ReturnType<typeof draw>) =>
  Object.fromEntries(w.findAll("nav a").map((a) => [a.text(), a.attributes("href")]));

describe("the public site's footer", () => {
  it("sends a visitor's links to login", () => {
    expect(links(draw())).toMatchObject({ Home: "/demo", Meetings: "/auth/login", Documents: "/auth/login", Login: "/auth/login" });
  });
  it("sends someone signed in from elsewhere to request access", () => {
    expect(links(draw({ user: { id: "u" } }))).toMatchObject({ Meetings: "/demo/request-join", "My portal": "/dashboard" });
  });
  it("opens the pages themselves for a member", () => {
    expect(links(draw({ user: { id: "u" }, member: true }))).toMatchObject({ Meetings: "/demo/meetings", Projects: "/demo/projects" });
  });
  it("leaves out a module the community has off", () => {
    expect(links(draw({ organization: { ...org, modules: { projects: false } } }))).not.toHaveProperty("Projects");
  });
  it("signs the copyright with the legal name, or the community's name without one", () => {
    expect(draw({ organization: { ...org, legal_name: "Harborview Lofts Association, Inc." } }).text()).toContain("Harborview Lofts Association, Inc.");
    expect(draw().find(".landing-footer__copyright").text()).toContain("Harborview");
  });
  it("names the management company only when the admin features it", () => {
    expect(draw().text()).not.toContain("Managed by");
    expect(draw({ pm: { company: "Pier Management", website: "pier.example" } }).text()).toContain("Managed by Pier Management");
  });
});
