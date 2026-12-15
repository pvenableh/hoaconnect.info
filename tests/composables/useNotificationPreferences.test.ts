/**
 * The notification switches (docs/spec-saving-state.md). Every save sends the
 * whole settings object and the server replaces the stored one, so:
 *   · nothing is sent before the stored settings have been read (it erased them);
 *   · two switches flipped together are two saves in turn, and one failing puts
 *     back that one alone, on screen and on the server.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

let stored: Record<string, unknown>;
let readFails = false;
const patch = vi.fn(async (_body: any): Promise<void> => {});
vi.stubGlobal("$fetch", async (_url: string, o?: any) => {
  if (o?.method === "PATCH") {
    await patch(o.body);
    stored = o.body.notification_preferences;
    return {};
  }
  if (readFails) throw new Error("down");
  return { email_enabled: true, notification_preferences: stored };
});

async function fresh() {
  vi.resetModules();
  return (await import("../../core/app/composables/useNotificationPreferences")).useNotificationPreferences();
}

beforeEach(() => {
  stored = { digest_enabled: true, meetings: false };
  readFails = false;
  patch.mockReset();
  patch.mockResolvedValue(undefined);
});

describe("useNotificationPreferences", () => {
  it("reads the stored settings before the first save, so none are erased", async () => {
    const p = await fresh();
    expect(await p.setBellEnabled("requests" as never, false)).toBe(true);
    expect(stored).toEqual({ digest_enabled: true, meetings: false, requests_bell: false });
  });

  it("sends nothing when they cannot be read", async () => {
    readFails = true;
    const p = await fresh();
    expect(await p.setEmailEnabled("requests" as never, false)).toBe(false);
    expect(patch).not.toHaveBeenCalled();
    expect(p.emailEnabled("requests" as never)).toBe(true);
  });

  it("puts back only the switch that failed", async () => {
    const p = await fresh();
    await p.load();
    patch.mockRejectedValueOnce(new Error("down"));
    const first = p.setBellEnabled("requests" as never, false);
    const second = p.setBellEnabled("meetings" as never, false);
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(p.bellEnabled("requests" as never)).toBe(true);
    expect(p.bellEnabled("meetings" as never)).toBe(false);
    expect(stored).toEqual({ digest_enabled: true, meetings: false, meetings_bell: false });
  });
});
