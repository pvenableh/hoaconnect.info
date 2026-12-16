/**
 * The phone line's admin page (docs/spec-phone-line.md §14.2, §14.3, §16
 * "PH.8"): every state has its own screen with the spec's words; turning on,
 * turning off and releasing the number each ask first, as different things; a
 * route's own sentence (setup_unfinished too) is what an error shows.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { api, confirmMock, entry, installGlobals, lineOf, promptMock, refusal, resetKit, show, stateOf, toast } from "./phone-line-kit";

vi.mock("vue-sonner", () => import("./phone-line-toast"));
installGlobals();

const { default: Page } = await import("../../app/components/pages/PhoneLinePage.vue");

const open: VueWrapper[] = [];
async function page(state: unknown) {
  if (state instanceof Error) api.state.mockRejectedValue(state);
  else api.state.mockResolvedValue(state);
  const w = await show(Page);
  open.push(w);
  return w;
}
const button = (w: VueWrapper, text: string) => w.findAll("button").find((b) => b.text() === text)!;
const screen = (w: VueWrapper) => w.get("[data-screen]").attributes("data-screen");

beforeEach(() => resetKit());
afterEach(() => open.splice(0).forEach((w) => w.unmount()));

describe("a screen for every state (§14.2)", () => {
  it("loading shows skeleton rows, then failed offers Try again", async () => {
    api.state.mockReturnValue(new Promise(() => {}));
    const w = await show(Page);
    open.push(w);
    expect(screen(w)).toBe("loading");

    const bad = await page(new Error("down"));
    expect(screen(bad)).toBe("failed");
    expect(bad.text()).toContain("We couldn't load your phone line.");
    api.state.mockResolvedValue(stateOf());
    await button(bad, "Try again").trigger("click");
    await flushPromises();
    expect(bad.text()).toContain("(510) 555-0142");
  });

  it("off, never had a number: the offer and its price", async () => {
    const w = await page(stateOf({ addons: { phone_line: false, phone_voice: false }, line: null, entries: [], usage: null }));
    expect(screen(w)).toBe("off_new");
    expect(w.text()).toContain("Give your community its own phone number");
    expect(w.text()).toContain("If nobody answers, the message is written out and sent to them.");
    expect(w.get("[data-testid=phone-price]").text()).toBe("$19 a month, or $190 a year, on your HOA Connect subscription. Calls are included, up to about 600 minutes a month.");
    expect(button(w, "Turn on phone line").attributes("disabled")).toBeUndefined();
  });

  it("off, demo: the same card with the button disabled and the reason", async () => {
    const w = await page(stateOf({ demo: true, addons: { phone_line: false, phone_voice: false }, line: null, entries: [], usage: null }));
    expect(screen(w)).toBe("off_demo");
    expect(w.text()).toContain("Give your community its own phone number");
    expect(button(w, "Turn on phone line").attributes("aria-disabled") ?? button(w, "Turn on phone line").attributes("disabled")).toBeDefined();
    expect(w.get("[data-testid=phone-demo-note]").text()).toBe("Add-ons can't be turned on in the demo.");
  });

  it("off, number held: when it goes, with Turn back on and the call list below", async () => {
    const w = await page(stateOf({ addons: { phone_line: false, phone_voice: false }, line: lineOf({ state: "suspended", releaseOn: "2027-01-15" }), entries: [], usage: null }));
    expect(screen(w)).toBe("off_held");
    expect(w.text()).toContain("Your phone line is off");
    expect(w.text()).toContain("We're holding (510) 555-0142 until January 15. Turn the phone line back on before then to keep it.");
    expect(button(w, "Turn back on")).toBeTruthy();
    expect(api.calls).toHaveBeenCalled();
  });

  it("off, number gone: the old number is released; Turn on phone line; calls below", async () => {
    const w = await page(stateOf({ addons: { phone_line: false, phone_voice: false }, line: lineOf({ state: "released", number: null, numberLabel: null }), entries: [], usage: null }));
    expect(screen(w)).toBe("off_gone");
    expect(w.text()).toContain("Your old number has been released. Your greeting and menu are saved for when you choose a new one.");
    expect(button(w, "Turn on phone line")).toBeTruthy();
    expect(api.calls).toHaveBeenCalled();
  });

  it("on, server not set up", async () => {
    const w = await page(stateOf({ configured: false, line: null }));
    expect(screen(w)).toBe("not_ready");
    expect(w.text()).toContain("Phone service isn't ready yet");
    expect(w.text()).toContain("We're finishing the set-up on our side. Contact support if this doesn't clear.");
  });

  it("on, no number: Choose a number opens the sheet", async () => {
    const w = await page(stateOf({ line: null, entries: [] }));
    expect(screen(w)).toBe("no_number");
    expect(w.text()).toContain("Pick a local number for your community. It stays yours when the board changes.");
    await button(w, "Choose a number").trigger("click");
    await flushPromises();
    expect(w.get(".sheet").attributes("data-title")).toBe("Choose a number");
  });

  it("on, pending: says which number, and re-reads every 5 seconds for a minute", async () => {
    vi.useFakeTimers();
    try {
      const w = await page(stateOf({ line: lineOf({ state: "pending" }) }));
      expect(screen(w)).toBe("pending");
      expect(w.text()).toContain("Setting up (510) 555-0142…");
      expect(w.text()).toContain("This usually takes a few seconds.");
      expect(api.state).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5000);
      expect(api.state).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(5000 * 20);
      expect(api.state).toHaveBeenCalledTimes(13);
    } finally {
      vi.useRealTimers();
    }
  });

  it("on, suspended and on, released", async () => {
    const s = await page(stateOf({ line: lineOf({ state: "suspended" }) }));
    expect(screen(s)).toBe("suspended");
    expect(s.text()).toContain("Turning your phone line back on…");
    expect(s.text()).toContain("This can take up to 15 minutes. Your number is safe.");

    const r = await page(stateOf({ line: lineOf({ state: "released", number: null, numberLabel: null }) }));
    expect(screen(r)).toBe("released");
    expect(r.text()).toContain("Choose a new number");
    expect(r.text()).toContain("Your greeting and menu are saved.");
    expect(button(r, "Choose a number")).toBeTruthy();
  });

  it("never shows a word the spec bans, on any screen", async () => {
    const BANNED = /directory entry|IVR|sub-account|TwiML|webhook|E\.164|provision|forward leg/i;
    for (const s of [
      stateOf(),
      stateOf({ line: null, entries: [] }),
      stateOf({ addons: { phone_line: false, phone_voice: false }, line: null, entries: [] }),
      stateOf({ line: lineOf({ state: "pending" }) }),
    ]) {
      const w = await page(s);
      expect(w.text()).not.toMatch(BANNED);
    }
  });
});

describe("the full page (§14.3)", () => {
  it("in order: number, notices, menu, greeting, voice, calls, this month, number", async () => {
    const w = await page(stateOf({ usage: { percent: 84, blocked: false, month: "2026-12" }, entries: [] }));
    expect(screen(w)).not.toBe("failed");
    const order = ["phone-header", "phone-notices", "phone-menu", "phone-greeting", "phone-voice", "phone-calls", "phone-usage", "phone-number-section"].map((id) =>
      w.html().indexOf(`data-testid="${id}"`),
    );
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(w.get("[data-testid=phone-number]").text()).toBe("(510) 555-0142");
    expect(w.get("[data-notice=eighty]").text()).toContain("You've used 84% of this month's calls");
    expect(w.get("[data-notice=eighty]").text()).toContain("At 100%, callers can only leave a voicemail until January 1.");
    expect(w.get("[data-notice=empty]").text()).toContain("Your menu is empty");
    expect(w.get("[data-testid=phone-usage]").text()).toContain("About 84% of this month's calls used");
    expect(w.get("[data-testid=phone-usage]").text()).not.toContain("$");
  });

  it("blocked: the month's calls are used up", async () => {
    const w = await page(stateOf({ usage: { percent: 205, blocked: true, month: "2026-12" } }));
    expect(w.get("[data-notice=blocked]").text()).toContain("You've used this month's calls");
    expect(w.get("[data-notice=blocked]").text()).toContain("Callers can still leave a voicemail. Calls go through again on January 1.");
    expect(w.get("[data-testid=phone-status]").text()).toBe("Voicemail only until January 1");
  });

  it("Add a choice on the empty-menu notice opens the choice sheet", async () => {
    const w = await page(stateOf({ entries: [] }));
    await w.get("[data-notice-action]").trigger("click");
    await flushPromises();
    expect(w.get(".sheet").attributes("data-title")).toBe("Add a choice");
  });
});

describe("turning the phone line on", () => {
  it("asks first with the price; Cancel changes nothing", async () => {
    const w = await page(stateOf({ addons: { phone_line: false, phone_voice: false }, line: null, entries: [], usage: null }));
    confirmMock.mockResolvedValueOnce(false);
    await button(w, "Turn on phone line").trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledWith({
      title: "Turn on the phone line?",
      body: "$19 a month is added to your subscription today, for the part of the month that's left.",
      confirmLabel: "Turn on",
    });
    expect(api.setAddon).not.toHaveBeenCalled();
  });

  it("Turn on switches it on, says so, and reads the state again", async () => {
    const w = await page(stateOf({ addons: { phone_line: false, phone_voice: false }, line: null, entries: [], usage: null }));
    api.setAddon.mockResolvedValue({ addon: "phone_line", enabled: true, addons: { phone_line: true, phone_voice: false }, held: null });
    api.state.mockResolvedValue(stateOf({ line: null, entries: [] }));
    await button(w, "Turn on phone line").trigger("click");
    await flushPromises();
    expect(api.setAddon).toHaveBeenCalledWith("phone_line", true);
    expect(toast.success).toHaveBeenCalledWith("Phone line is on");
    expect(screen(w)).toBe("no_number");
  });
});

describe("turning off and releasing are different actions", () => {
  it("Turn off asks with what is held and for how long, then says when it goes", async () => {
    const w = await page(stateOf());
    api.setAddon.mockResolvedValue({ addon: "phone_line", enabled: false, addons: { phone_line: false, phone_voice: false }, held: "2027-01-15" });
    api.state.mockResolvedValue(stateOf({ addons: { phone_line: false, phone_voice: false }, line: lineOf({ state: "suspended", releaseOn: "2027-01-15" }), entries: [] }));
    await w.get("[data-phone-off]").trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledWith({
      title: "Turn off the phone line?",
      body: "Calls stop right away. We'll hold (510) 555-0142 for 30 days, then release it. You won't be charged after today.",
      confirmLabel: "Turn off",
      destructive: true,
    });
    expect(api.setAddon).toHaveBeenCalledWith("phone_line", false);
    expect(toast.success).toHaveBeenCalledWith("Phone line is off. Your number is held until January 15.");
    expect(api.release).not.toHaveBeenCalled();
  });

  it("with the custom voice on, the confirm says that goes too", async () => {
    const w = await page(stateOf({ addons: { phone_line: true, phone_voice: true }, line: lineOf({ voice: { choice: "us-woman", inUse: "custom", failed: [] } }) }));
    confirmMock.mockResolvedValueOnce(false);
    await w.get("[data-phone-off]").trigger("click");
    await flushPromises();
    expect((confirmMock.mock.calls[0]![0] as any).body).toMatch(/ This turns off the custom voice too\.$/);
    expect(api.setAddon).not.toHaveBeenCalled();
  });

  it("Release asks to type the last four digits, sends the full number, and leaves the add-on on", async () => {
    const w = await page(stateOf());
    api.release.mockResolvedValue(stateOf({ line: lineOf({ state: "released", number: null, numberLabel: null }), entries: [] }));
    promptMock.mockImplementation(async (o: any) => {
      await expect(o.save("1111")).rejects.toThrow("Those aren't the last four digits of this number.");
      await o.save("0142");
      return "0142";
    });
    await w.get("[data-phone-release]").trigger("click");
    await flushPromises();
    const opts = promptMock.mock.calls[0]![0] as any;
    expect(opts.title).toBe("Release (510) 555-0142?");
    expect(opts.body).toBe(
      "Your community loses this number for good and someone else can take it. This can't be undone. The phone line add-on stays on, so you can choose another number.",
    );
    expect(opts.confirmLabel).toBe("Release number");
    expect(opts.destructive).toBe(true);
    expect(api.release).toHaveBeenCalledTimes(1);
    expect(api.release).toHaveBeenCalledWith("+15105550142");
    expect(api.setAddon).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Number released");
    expect(screen(w)).toBe("released");
  });

  it("a refused release keeps the dialog open with the server's sentence", async () => {
    const w = await page(stateOf());
    api.release.mockRejectedValue(refusal("We couldn't release the number. Nothing has changed. Try again.", "provider", 502));
    let thrown = "";
    promptMock.mockImplementation(async (o: any) => {
      await o.save("0142").catch((e: Error) => (thrown = e.message));
      return null;
    });
    await w.get("[data-phone-release]").trigger("click");
    await flushPromises();
    expect(thrown).toBe("We couldn't release the number. Nothing has changed. Try again.");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("the page says which is which, in two rows", async () => {
    const w = await page(stateOf());
    expect(w.get("[data-testid=phone-release-row]").text()).toContain("The phone line stays on");
    expect(w.get("[data-testid=phone-off-row]").text()).toContain("Your number is held for 30 days");
  });
});

describe("an error shows the server's own sentence", () => {
  it.each([
    ["The phone company didn't confirm your number. Give it a few minutes, then check here again.", "setup_unfinished", 502],
    ["Your number was bought but we couldn't finish setting it up. It will finish on its own in a few minutes.", "setup_unfinished", 500],
    ["A number is already being set up. Give it a few minutes.", "setting_up", 409],
  ])("an unfinished purchase says so, closes the sheet and shows the number being set up: %s", async (msg, reason, status) => {
    const w = await page(stateOf({ line: null, entries: [] }));
    await button(w, "Choose a number").trigger("click");
    await flushPromises();
    api.numbers.mockResolvedValue({ numbers: [{ number: "+15105550143", label: "(510) 555-0143", place: "Oakland, CA" }] });
    await w.get("#phone-area").setValue("510");
    await w.get("[data-testid=phone-number-form]").trigger("submit");
    await flushPromises();
    await w.get("input[name=phone-number]").setValue(true);
    api.buy.mockRejectedValueOnce(refusal(msg, reason, status));
    api.state.mockResolvedValue(stateOf({ line: lineOf({ state: "pending" }), entries: [] }));
    await w.get("[data-phone-buy]").trigger("click");
    await flushPromises();
    expect(toast.error).toHaveBeenCalledWith(msg);
    expect(w.find("[data-testid=phone-number-form]").exists()).toBe(false);
    expect(screen(w)).toBe("pending");
  });

  it("a number someone else took: says so above a fresh list", async () => {
    const w = await page(stateOf({ line: null, entries: [] }));
    await button(w, "Choose a number").trigger("click");
    await flushPromises();
    api.numbers.mockResolvedValue({ numbers: [{ number: "+15105550143", label: "(510) 555-0143", place: "Oakland, CA" }] });
    await w.get("#phone-area").setValue("510");
    await w.get("[data-testid=phone-number-form]").trigger("submit");
    await flushPromises();
    await w.get("input[name=phone-number]").setValue(true);
    api.buy.mockRejectedValueOnce(refusal("Someone just took that number. Pick another.", "number_taken"));
    await w.get("[data-phone-buy]").trigger("click");
    await flushPromises();
    expect(api.numbers).toHaveBeenCalledTimes(2);
    expect(w.get("[data-testid=phone-number-error]").text()).toBe("Someone just took that number. Pick another.");
  });

  it("a refused turn-on shows the route's sentence in a toast", async () => {
    const w = await page(stateOf({ addons: { phone_line: false, phone_voice: false }, line: null, entries: [], usage: null }));
    api.setAddon.mockRejectedValue(refusal("Your subscription isn't active.", "no_subscription", 409));
    await button(w, "Turn on phone line").trigger("click");
    await flushPromises();
    expect(toast.error).toHaveBeenCalledWith("Your subscription isn't active.");
  });
});

describe("the menu and notices read from the state", () => {
  it("keeps entry rows in the full page", async () => {
    const w = await page(stateOf({ entries: [entry({ id: "e9", key: 3, label: "the property manager", target: { kind: "member", memberId: "m1" }, reach: "ok", who: "Sam Ortiz" })] }));
    expect(w.get("[data-entry=e9]").text()).toContain("3 · the property manager");
    expect(w.get("[data-entry=e9]").text()).toContain("Rings Sam Ortiz");
  });
});
