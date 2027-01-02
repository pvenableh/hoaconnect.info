/** A project's proposals and contracts (app/components/projects/ProjectProposals.vue), and the Files card beside them. Made-up data. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref, watch } from "vue";
import ProjectProposals from "../../app/components/projects/ProjectProposals.vue";
import ProjectPapers from "../../app/components/projects/ProjectPapers.vue";
import ProjectOverview from "../../app/components/projects/ProjectOverview.vue";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
const paper = vi.hoisted(() => ({ may: false }));
vi.mock("../../app/components/projects/paper-wizard-access", () => ({ usePaperWizardAccess: () => ({ may: { value: paper.may }, mayOn: () => paper.may }) }));
const fetched = vi.fn();
for (const [k, v] of Object.entries({
  computed, ref, watch, onMounted, $fetch: fetched,
  useCookie: (_: string, o: { default: () => unknown }) => ref(o.default()),
  useConfirm: () => ({ confirm: vi.fn() }),
  useOrgNavigation: () => ({ buildOrgPath: (p: string) => `/demo${p}` }),
  useSaving: () => ({ root: ref(null), is: () => false, run: (_: string, f: () => unknown) => f() }),
})) vi.stubGlobal(k, v);

const rec = (r: object) => ({ id: "r1", kind: "proposal", title: "14 cameras", outcome: "accepted", amount: 7575, amountPer: "once", datedOn: "2025-03-05", startsOn: null, endsOn: null, summary: null, file: { name: "p.pdf" }, project: null, payments: [], vendor: { id: "v1", label: "Camera Co" }, fileSize: 500, ...r });
const button = defineComponent({ setup: (_, { slots }) => () => h("button", { type: "button" }, slots.default?.()) });
const stubs = {
  Icon: true, ActionButton: button, AppButton: button, ProjectsProjectStory: true, ProjectsVendorChips: true, ProjectsConnectPaymentSheet: true, ProjectsProjectFigures: true, ProjectsSpendChart: true,
  AppStatusDot: defineComponent({ props: ["label"], setup: (p) => () => h("span", p.label) }),
  NuxtLink: defineComponent({ props: ["to"], setup: (p, { slots }) => () => h("a", { href: p.to }, slots.default?.()) }),
};
const open = (props: object = {}) => mount(ProjectProposals, { props: { projectId: "p1", orgId: "o1", ...props }, global: { stubs } });

describe("ProjectProposals", () => {
  beforeEach(() => void fetched.mockReset());

  it("says who, what, how much and what was decided, with the document", async () => {
    fetched.mockResolvedValue({ records: [rec({})] });
    const w = open({ linkVendors: true });
    await flushPromises();
    for (const t of ["Camera Co", "14 cameras", "$7,575", "Went ahead"]) expect(w.text()).toContain(t);
    expect(w.get('a[href="/demo/admin/vendors/v1"]').text()).toBe("Camera Co");
    expect(w.get('[data-testid="proposal-open"]').attributes("href")).toBe("/api/org/vendors/v1/records/r1/file?orgId=o1");
  });

  it("names the vendor without a link for someone who cannot open its page", async () => {
    fetched.mockResolvedValue({ records: [rec({ file: null })] });
    const w = open();
    await flushPromises();
    expect(w.findAll("a")).toHaveLength(0);
    expect(w.text()).toContain("Camera Co");
  });

  it("is not there with nothing to show, or for someone who may not read it", async () => {
    fetched.mockResolvedValueOnce({ records: [] });
    const none = open();
    fetched.mockRejectedValueOnce({ statusCode: 403 });
    const refused = open();
    await flushPromises();
    for (const w of [none, refused]) expect(w.find("section").exists()).toBe(false);
  });

  it("is there with nothing in it for someone who may add one, and asks for the wizard", async () => {
    fetched.mockResolvedValue({ records: [] });
    const w = open({ adds: true });
    await flushPromises();
    expect(w.text()).toContain("its dates join this project");
    await w.get('[data-testid="paper-add"]').trigger("click");
    expect(w.emitted("add")).toHaveLength(1);
  });

  it("offers the wizard on a project only to whoever may use it there, and reads the papers again after", async () => {
    fetched.mockResolvedValue({ records: [] });
    const Wizard = defineComponent({ name: "PaperWizardStub", props: ["open", "project"], emits: ["made", "update:open"], setup: (p) => () => h("div", { "data-testid": "wizard" }, String(p.open)) });
    const papers = () => mount(ProjectPapers, { props: { orgId: "o1", project: { id: "p1", title: "Roof", team: { id: "t1" }, parent_project: "p0", member_visible: true } as any }, global: { stubs: { ...stubs, ProjectsProjectProposals: ProjectProposals, ProjectsPaperWizard: Wizard } } });
    const no = papers();
    await flushPromises();
    expect(no.find('[data-testid="wizard"]').exists()).toBe(false);
    paper.may = true;
    const w = papers();
    await flushPromises();
    await w.get('[data-testid="paper-add"]').trigger("click");
    const wizard = w.getComponent(Wizard);
    expect(wizard.props()).toMatchObject({ open: true, project: { id: "p1", title: "Roof", team: "t1", parent: "p0", memberVisible: true } });
    const reads = fetched.mock.calls.length;
    wizard.vm.$emit("made", "p1");
    await flushPromises();
    expect(fetched.mock.calls.length).toBe(reads + 1);
    expect(w.emitted("changed")).toHaveLength(1);
    paper.may = false;
  });

  it("says when it didn't load, and tries again", async () => {
    fetched.mockRejectedValueOnce({ statusCode: 503 }).mockResolvedValueOnce({ records: [rec({})] });
    const w = open();
    await flushPromises();
    expect(w.text()).toContain("didn't load");
    await w.get("button").trigger("click");
    await flushPromises();
    expect(w.text()).toContain("14 cameras");
  });

  it("keeps the same document from being listed twice", async () => {
    fetched.mockResolvedValue({ records: [rec({})] });
    const file = (id: string, name: string, size: number) => ({ directus_files_id: { id, filename_download: name, type: "application/pdf", filesize: size } });
    const w = mount(ProjectOverview, {
      props: { orgId: "o1", project: { id: "p1", title: "Cameras", payments: [], files: [file("f1", "same.pdf", 500), file("f2", "warranty.pdf", 90)] } as any },
      global: { stubs: { ...stubs, ProjectsProjectPapers: ProjectPapers, ProjectsProjectProposals: ProjectProposals } },
    });
    await flushPromises();
    expect(w.text()).toContain("warranty.pdf");
    expect(w.text()).not.toContain("same.pdf");
  });
});
