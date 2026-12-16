/** useOrgStorage().setAddon posts to the route that owns the add-on's kind. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ref } from "vue";

const fetchMock = vi.fn(async () => ({}));
vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("useState", (_k: string, init: () => unknown) => ref(init()));
vi.stubGlobal("useDirectusFiles", () => ({ getUrl: vi.fn(), getOptimizedUrl: vi.fn() }));

const { useOrgStorage } = await import("#core/app/composables/useOrgStorage");

beforeEach(() => fetchMock.mockClear());

describe("setAddon", () => {
  it.each([
    ["extra_storage_100", "/api/org/storage/addon"],
    ["connection_access", "/api/org/connections/addon"],
    ["connection_cameras", "/api/org/connections/addon"],
    ["phone_line", "/api/org/phone/addon"],
    ["phone_voice", "/api/org/phone/addon"],
  ])("%s goes to %s", async (addon, url) => {
    await useOrgStorage().setAddon(addon, true);
    expect(fetchMock).toHaveBeenCalledWith(url, { method: "POST", body: { orgId: undefined, addon, enabled: true } });
  });
});
