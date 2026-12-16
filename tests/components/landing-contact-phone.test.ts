/**
 * The public site's contact section and the phone line (docs/spec-phone-line.md
 * §14.10): the same number as the footer, unless the property manager is the contact.
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import LandingContact from "~/components/Org/Landing/LandingContact.vue";

const org = { name: "Harborview", phone: "555-0100", property_manager: { company: "Pier Management", phone: "555-0177" } };
const phone = (organization: object, cfg: object = {}) =>
  mount(LandingContact as any, {
    props: { organization, slug: "demo", cfg },
    global: { stubs: { NuxtLink: true } },
  })
    .find("a[href^='tel:']")
    .text();

describe("the contact section's number", () => {
  it("is the community's phone when there is no phone line", () => {
    expect(phone({ ...org, phone_line_number: null })).toBe("555-0100");
  });
  it("is the phone line when the answer carries one", () => {
    expect(phone({ ...org, phone_line_number: "+15105550142" })).toBe("(510) 555-0142");
  });
  it("stays the property manager's when they are the contact", () => {
    expect(phone({ ...org, phone_line_number: "+15105550142" }, { pm_contact: true })).toBe("555-0177");
  });
});
