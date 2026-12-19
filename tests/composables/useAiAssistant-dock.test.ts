/**
 * The Assistant's dock choice is remembered per person on this device (keyed
 * by the signed-in user, so a shared computer keeps each person's choice), and
 * every request to open it — even while it is open — bumps `summoned`, which
 * brings a docked panel back in front of a record (AiAssistantPanel).
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { ref, computed, readonly } from "vue";

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("computed", computed);
  vi.stubGlobal("readonly", readonly);
  vi.stubGlobal("useAiAccess", () => ({ can: () => true }));
});

const load = async () => (await import("#core/app/composables/useAiAssistant")).useAiAssistant;

describe("the Assistant's dock choice", () => {
  it("is each person's own", async () => {
    const a = (await load())();
    a.loadDock("user-a");
    expect(a.docked.value).toBe(false);
    a.setDocked(true);
    expect(localStorage.getItem("hoa:ai-dock:user-a")).toBe("1");

    a.loadDock("user-b");
    expect(a.docked.value).toBe(false);

    a.loadDock("user-a");
    expect(a.docked.value).toBe(true);
    a.setDocked(false);
    expect(localStorage.getItem("hoa:ai-dock:user-a")).toBeNull();
  });

  it("is not kept for no one", async () => {
    const a = (await load())();
    a.loadDock(null);
    a.setDocked(true);
    expect(localStorage.length).toBe(0);
  });

  it("counts every summons, even of an open panel", async () => {
    const a = (await load())();
    a.open();
    a.open();
    a.openWith("Who is the treasurer?");
    a.openReview();
    expect(a.summoned.value).toBe(4);
    a.close();
    a.toggle();
    expect(a.summoned.value).toBe(5);
  });
});
