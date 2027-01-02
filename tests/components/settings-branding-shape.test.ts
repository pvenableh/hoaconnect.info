/**
 * Organization › Branding in the settings shape (docs/plan-ux-rollout.md W12.1,
 * 2.9 Settings): grouped rows, each opening its sheet, and every sheet's Save
 * writes the same block_settings payload the form always wrote. The email
 * sender below it is two rows: the name saves from its sheet, the domain's
 * sheet keeps its own verbs.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref, watch } from "vue";
import { DEFAULT_CC_BCC_THRESHOLD } from "#core/shared/email/cc";
import { SegmentedStandIn } from "../helpers/stand-ins";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("onMounted", onMounted);
vi.mock("vue-sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));

const updateSettings = vi.fn(async (_id: string, patch: Record<string, unknown>) => ({ id: "s1", ...patch }));
const createSettings = vi.fn();
vi.stubGlobal("useDirectusItems", () => ({ update: updateSettings, create: createSettings }));
const uploadMock = vi.fn(async (_f: File, _m?: unknown) => ({ id: "f-new" }));
vi.stubGlobal("useDirectusFiles", () => ({ upload: uploadMock }));
// The canvas work is the helper's own (photo-upload.test.ts); here only what the form does with its answer.
const fitForUploadMock = vi.fn();
vi.mock("#core/app/utils/photo-upload", async (orig) => ({ ...(await orig<object>()), fitForUpload: (...a: unknown[]) => fitForUploadMock(...a) }));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directus: { url: "https://cms" }, fromEmail: "noreply@hoaconnect.info" } }));
vi.stubGlobal("useDebounceFn", (fn: () => void) => fn);
const fetchMock = vi.fn();
vi.stubGlobal("$fetch", (...a: unknown[]) => fetchMock(...a));

const { default: BrandingSettingsForm } = await import("../../app/components/Settings/BrandingSettingsForm.vue");
const { default: EmailSenderForm } = await import("../../app/components/Settings/EmailSenderForm.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const Row = defineComponent({
  inheritAttrs: false,
  props: ["title", "meta", "button", "icon", "status", "statusLabel"],
  setup: (p, { attrs, slots }) => () =>
    h("button", { type: "button", ...attrs }, [h("span", p.title), " ", h("span", p.meta), slots.trailing?.()]),
});
const Sheet = defineComponent({
  props: ["open", "title"],
  setup: (p, { slots }) => () => (p.open ? h("section", { "data-sheet": p.title }, [slots.default?.(), slots.footer?.()]) : null),
});
const Field = (tag: string) =>
  defineComponent({
    inheritAttrs: false,
    props: ["modelValue"],
    emits: ["update:modelValue"],
    setup: (p, { attrs, emit }) => () =>
      h(tag, { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
  });
const Button = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const stubs = {
  AppGroupedList: pass("ul"),
  AppGroupedRow: Row,
  AppBottomSheet: Sheet,
  AppInput: Field("input"),
  AppTextarea: Field("textarea"),
  AppSegmentedControl: SegmentedStandIn,
  AppButton: Button,
  AppSwitch: defineComponent({ props: ["modelValue"], emits: ["update:modelValue"], setup: (p, { emit }) => () => h("button", { type: "button", "data-switch": "", onClick: () => emit("update:modelValue", !p.modelValue) }) }),
  SettingsBrandMarkPreview: pass(),
  Label: pass("label"),
  Icon: pass("i"),
};

const SETTINGS = { id: "s1", title: "Elm Court", app_name: "Elm", description: "A quiet street", logo: "f-logo", header_text: "Official", email_layout: "classic" };
/** The one payload the form has always written. */
const payload = (over: Record<string, unknown> = {}) => ({
  title: "Elm Court",
  app_name: "Elm",
  description: "A quiet street",
  heading_font: "sans-serif",
  body_font: "sans-serif",
  logo: "f-logo",
  icon: null,
  header_image: null,
  header_text: "Official",
  homepage_url: null,
  email_footer_text: null,
  email_layout: "classic",
  social_links: null,
  email_callout: null,
  email_callout_image: null,
  footer_image: null,
  cc_bcc_threshold: DEFAULT_CC_BCC_THRESHOLD,
  status: "published",
  ...over,
});

const mountBranding = () =>
  mount(BrandingSettingsForm, { props: { organization: { id: "o1", name: "Elm HOA" } as any, settings: { ...SETTINGS } as any }, global: { stubs } });
const submit = async (w: ReturnType<typeof mount>, form = "form") => {
  await w.find(form).trigger("submit");
  await flushPromises();
};

beforeEach(() => {
  updateSettings.mockClear();
  uploadMock.mockClear();
  fitForUploadMock.mockReset();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) =>
    url === "/api/email/sender/status"
      ? { orgName: "Elm HOA", fromName: "Elm Board", fromEmail: null, domain: null, verified: false, dns: [] }
      : {},
  );
});

describe("Branding in the settings shape", () => {
  it("draws the groups as rows with what is on file, and no card or page-wide Save", () => {
    const w = mountBranding();
    expect(w.find("[data-testid=branding-row-marks]").text()).toContain("Logo · no square icon");
    expect(w.find("[data-testid=branding-row-palette]").text()).toContain("The platform's default colors");
    expect(w.find("[data-testid=branding-row-site]").text()).toContain("Elm Court");
    expect(w.find("[data-testid=branding-row-header]").text()).toContain("Official · Classic");
    expect(w.text()).not.toContain("Save Branding");
    expect(w.find("[data-sheet]").exists()).toBe(false);
  });

  it.each([
    ["marks", "Logo and icon"],
    ["palette", "Colors"],
    ["site", "Site content"],
    ["header", "Email header and layout"],
    ["footer", "Email footer"],
    ["social", "Social links"],
    ["callout", "Closing callout"],
    ["cc", "CC and BCC cutoff"],
    ["preview", "Email preview"],
  ])("the %s row opens its sheet", async (row, title) => {
    const w = mountBranding();
    await w.find(`[data-testid=branding-row-${row}]`).trigger("click");
    expect(w.find(`[data-sheet='${title}']`).exists()).toBe(true);
  });

  it("keeps the header image on any save, and takes it off when asked", async () => {
    const w = mount(BrandingSettingsForm, { props: { organization: { id: "o1", name: "Elm HOA" } as any, settings: { ...SETTINGS, header_image: { id: "f-head" } } as any }, global: { stubs } });
    expect(w.find("[data-testid=branding-row-marks]").text()).toContain("Header image");
    await w.find("[data-testid=branding-row-marks]").trigger("click");
    await submit(w);
    expect(updateSettings).toHaveBeenLastCalledWith("s1", payload({ header_image: "f-head" }));
    await w.find("[data-testid=branding-row-marks]").trigger("click");
    await w.findAll("button").find((b) => b.text().includes("Remove Header Image"))!.trigger("click");
    await submit(w);
    expect(updateSettings).toHaveBeenLastCalledWith("s1", payload({ header_image: null }));
  });

  it("Closing callout: shows the default, saves own words, and turns off", async () => {
    const w = mountBranding();
    expect(w.find("[data-testid=branding-row-callout]").text()).toContain("We are here for you");
    await w.find("[data-testid=branding-row-callout]").trigger("click");
    expect(w.find("[data-testid=branding-callout-preview]").text()).not.toContain("Reply to this email");
    await w.find("#callout-heading").setValue("Call us any time");
    expect(w.find("[data-testid=branding-callout-preview]").text()).toContain("Call us any time");
    await submit(w);
    expect(updateSettings).toHaveBeenCalledWith("s1", payload({ email_callout: { heading: "Call us any time" } }));
    await w.find("[data-testid=branding-row-callout]").trigger("click");
    await w.find("[data-switch]").trigger("click");
    await submit(w);
    expect(updateSettings).toHaveBeenLastCalledWith("s1", payload({ email_callout: { off: true } }));
  });

  it("Social links: an @name is stored as the page's address, and a wrong one is said, not saved", async () => {
    const w = mountBranding();
    expect(w.find("[data-testid=branding-row-social]").text()).toContain("None yet");
    await w.find("[data-testid=branding-row-social]").trigger("click");
    await w.find("#social-facebook").setValue("https://example.com/elm");
    await submit(w);
    expect(updateSettings).not.toHaveBeenCalled();
    expect(w.find("#social-facebook-error").text()).toContain("Facebook page's address");
    await w.find("#social-facebook").setValue("");
    await w.find("#social-instagram").setValue("@elmcourt");
    await submit(w);
    expect(updateSettings).toHaveBeenCalledWith("s1", payload({ social_links: { instagram: "https://www.instagram.com/elmcourt" } }));
  });

  it("Site content saves the same payload as before", async () => {
    const w = mountBranding();
    await w.find("[data-testid=branding-row-site]").trigger("click");
    await w.find("#title").setValue("Elm Court Homes");
    await submit(w);
    expect(updateSettings).toHaveBeenCalledWith("s1", payload({ title: "Elm Court Homes" }));
    expect(w.find("[data-sheet]").exists()).toBe(false);
  });

  it("Footer and CC save the same payload as before", async () => {
    const w = mountBranding();
    await w.find("[data-testid=branding-row-footer]").trigger("click");
    await w.find("#homepage_url").setValue("https://elm.example");
    await submit(w);
    expect(updateSettings).toHaveBeenLastCalledWith("s1", payload({ homepage_url: "https://elm.example" }));

    await w.find("[data-testid=branding-row-cc]").trigger("click");
    await w.find("#cc_bcc_threshold").setValue("12");
    await submit(w);
    expect(updateSettings).toHaveBeenLastCalledWith("s1", expect.objectContaining({ cc_bcc_threshold: 12 }));
  });

  it("Colors writes the palette only once a color is picked", async () => {
    const w = mountBranding();
    await w.find("[data-testid=branding-row-palette]").trigger("click");
    const primary = w.find("#primaryColor");
    await primary.setValue("#112233");
    await submit(w);
    expect(updateSettings).toHaveBeenCalledWith(
      "s1",
      payload({ colors: [{ primary: "#112233", secondary: "#64748b", accent: "#f59e0b" }] }),
    );
  });

  it("a cancelled edit does not ride along with another group's save", async () => {
    const w = mountBranding();
    await w.find("[data-testid=branding-row-palette]").trigger("click");
    await w.find("#primaryColor").setValue("#112233");
    await w.findAll("button").find((b) => b.text() === "Cancel")!.trigger("click");
    await w.find("[data-testid=branding-row-site]").trigger("click");
    await submit(w);
    expect(updateSettings).toHaveBeenCalledWith("s1", payload());
  });
});

describe("Email sender in the settings shape", () => {
  const mountSender = async () => {
    const w = mount(EmailSenderForm, { props: { organization: { id: "o1", name: "Elm HOA" } as any }, global: { stubs } });
    await flushPromises();
    return w;
  };

  it("shows the sender and the domain as rows", async () => {
    const w = await mountSender();
    expect(w.find("[data-testid=sender-row-name]").text()).toContain("Elm Board <noreply@hoaconnect.info>");
    expect(w.find("[data-testid=sender-row-domain]").text()).toContain("Not set");
  });

  it("Sender name opens its sheet and saves through the same route", async () => {
    const w = await mountSender();
    await w.find("[data-testid=sender-row-name]").trigger("click");
    await w.find("#from_name").setValue("Elm Court Board");
    await submit(w);
    expect(fetchMock).toHaveBeenCalledWith("/api/email/sender/settings", {
      method: "POST",
      body: { organizationId: "o1", fromName: "Elm Court Board" },
    });
    expect(w.find("[data-sheet]").exists()).toBe(false);
  });

  it("Sending domain opens its sheet with Authenticate on the same route", async () => {
    const w = await mountSender();
    await w.find("[data-testid=sender-row-domain]").trigger("click");
    expect(w.find("[data-sheet='Sending domain']").exists()).toBe(true);
    await w.find("#email_domain").setValue("elm.example");
    await w.findAll("button").find((b) => b.text().includes("Authenticate"))!.trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/email/sender/authenticate", {
      method: "POST",
      body: { organizationId: "o1", domain: "elm.example" },
    });
  });

  it("a logo over 4 MB is redrawn to fit, never below 1280 px, and the smaller one is uploaded", async () => {
    const big = new File(["x"], "logo.png", { type: "image/png" });
    const small = new File(["y"], "logo.jpg", { type: "image/jpeg" });
    fitForUploadMock.mockResolvedValue({ file: small });
    const w = mountBranding();
    await w.find("[data-testid=branding-row-marks]").trigger("click");
    const input = w.find("input[type=file]");
    Object.defineProperty(input.element, "files", { value: [big] });
    await input.trigger("change");
    await flushPromises();
    expect(fitForUploadMock).toHaveBeenCalledWith(big, expect.objectContaining({ minEdge: 1280 }));
    await submit(w);
    expect(uploadMock).toHaveBeenCalledWith(small, expect.objectContaining({ title: "Elm HOA Logo" }));
    expect(updateSettings).toHaveBeenCalledWith("s1", payload({ logo: "f-new" }));
  });

  it("a logo that still can't fit is refused with the 4 MB message and nothing is uploaded", async () => {
    const { toast } = await import("vue-sonner");
    fitForUploadMock.mockResolvedValue({ error: "That photo is over 4 MB. Save a smaller copy and try again." });
    const w = mountBranding();
    await w.find("[data-testid=branding-row-marks]").trigger("click");
    const input = w.find("input[type=file]");
    Object.defineProperty(input.element, "files", { value: [new File(["x"], "huge.png", { type: "image/png" })] });
    await input.trigger("change");
    await flushPromises();
    expect(toast.error).toHaveBeenCalledWith("That photo is over 4 MB. Save a smaller copy and try again.");
    await submit(w);
    expect(uploadMock).not.toHaveBeenCalled();
  });
});
