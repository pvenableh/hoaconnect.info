/**
 * The phone line's parts (docs/spec-phone-line.md §14.5 to §14.9, §16 "PH.8"):
 * what each menu row says for each reach, the choice sheet's swap hint and live
 * "Callers hear" line, quiet hours, the voice offer and its failed-prompts
 * notice, and the call list, including a voicemail that is someone else's.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { reactive } from "vue";
import { api, callOf, confirmMock, entry, installGlobals, lineOf, listBoard, listMembers, refusal, resetKit, show, stateOf, toast } from "./phone-line-kit";
import type { PhoneEntry } from "../../core/shared/phone/types";

vi.mock("vue-sonner", () => import("./phone-line-toast"));
installGlobals();

const { default: Menu } = await import("../../app/components/PhoneLine/Menu.vue");
const { default: ChoiceSheet } = await import("../../app/components/PhoneLine/ChoiceSheet.vue");
const { default: Greeting } = await import("../../app/components/PhoneLine/Greeting.vue");
const { default: Voice } = await import("../../app/components/PhoneLine/Voice.vue");
const { default: Calls } = await import("../../app/components/PhoneLine/Calls.vue");

const open: VueWrapper[] = [];
const mounted = async (C: any, props: Record<string, unknown> = {}) => {
  const w = await show(C, props);
  open.push(w);
  return w;
};
const button = (w: VueWrapper, text: string) => w.findAll("button").find((b) => b.text() === text)!;

beforeEach(() => resetKit());
afterEach(() => open.splice(0).forEach((w) => w.unmount()));

const seat = (reach: PhoneEntry["reach"], over: Partial<PhoneEntry> = {}) =>
  entry({ id: "e1", key: 1, label: "the board president", target: { kind: "board_seat", title: "president" }, reach, who: "Ana Ruiz", ...over });
const person = (reach: PhoneEntry["reach"]) => entry({ id: "e2", key: 2, label: "the manager", target: { kind: "member", memberId: "m1" }, reach, who: "Ana Ruiz" });
const typed = (reach: PhoneEntry["reach"]) => entry({ id: "e3", key: 3, label: "the office", target: { kind: "number", number: "+15105552233" }, reach });

describe("each menu row says what it does (§14.5)", () => {
  const line = async (e: PhoneEntry) => {
    const w = await mounted(Menu, { entries: [e] });
    return { w, text: w.get(`[data-entry=${e.id}] [data-line]`).text(), tone: w.get(`[data-entry=${e.id}] [data-line]`).attributes("data-line") };
  };

  it.each([
    ["a seat that rings", seat("ok"), "Rings Ana Ruiz, current president", "info"],
    ["a person that rings", person("ok"), "Rings Ana Ruiz", "info"],
    ["a typed number that rings", typed("ok"), "Rings (510) 555-2233", "info"],
    ["voicemail only", entry({ id: "e4", key: 4, label: "Messages" }), "Takes a message for the admins", "info"],
    ["a vacant seat", seat("vacant", { who: null }), "Nobody is president right now. Callers go to voicemail.", "warn"],
    ["a vice president, vacant", seat("vacant", { who: null, target: { kind: "board_seat", title: "vice_president" } }), "Nobody is vice president right now. Callers go to voicemail.", "warn"],
    ["no phone number", person("no_phone"), "Ana Ruiz has no phone number on file. Callers go to voicemail.", "warn"],
    ["a number on file that cannot be called", person("bad_number"), "We can't call the number on file for Ana Ruiz. Callers go to voicemail.", "warn"],
    ["a typed number that cannot be called", typed("bad_number"), "We can't call this number. Callers go to voicemail.", "warn"],
    ["a member who left", person("inactive"), "This person is no longer an active member. Callers go to voicemail.", "warn"],
    ["no sign-in", person("no_account"), "Ana Ruiz hasn't signed in to HOA Connect. Messages go to the admins.", "warn"],
  ])("%s", async (_name, e, text, tone) => {
    const r = await line(e as PhoneEntry);
    expect(r.text).toBe(text);
    expect(r.tone).toBe(tone);
  });

  it("an entry that is off says so", async () => {
    const w = await mounted(Menu, { entries: [seat("ok", { active: false })] });
    const row = w.get("[data-entry=e1]");
    expect(row.text()).toContain("Off");
    expect(row.text()).toContain("Callers don't hear this choice.");
    expect(row.text()).not.toContain("Rings");
  });

  it("no phone number offers Add number; the other warnings do not", async () => {
    const w = await mounted(Menu, { entries: [person("no_phone"), seat("vacant", { id: "e5", key: 5, who: null })] });
    expect(w.get("[data-entry=e2] [data-add-number]").attributes("to")).toBe("/elm/admin/members/m1");
    expect(w.find("[data-entry=e5] [data-add-number]").exists()).toBe(false);
  });

  it("always ends with the no-key line and Add a choice; at nine keys it is hidden", async () => {
    const w = await mounted(Menu, { entries: [seat("ok")] });
    expect(w.get("[data-testid=phone-no-key]").text()).toBe("No key pressed: takes a message for the admins");
    expect(w.find("[data-add-choice]").exists()).toBe(true);
    const nine = Array.from({ length: 9 }, (_, i) => entry({ id: `n${i}`, key: i + 1, label: `Choice ${i + 1}` }));
    const full = await mounted(Menu, { entries: nine });
    expect(full.find("[data-add-choice]").exists()).toBe(false);
    expect(full.get("[data-testid=phone-menu-full]").text()).toBe("All nine keys are in use");
    expect(full.get("[data-testid=phone-no-key]").exists()).toBe(true);
  });
});

describe("the choice sheet (§14.5)", () => {
  const entries = [seat("ok"), entry({ id: "e2", key: 2, label: "the property manager" })];
  const sheet = (over: Record<string, unknown> = {}) => mounted(ChoiceSheet, { open: true, entry: null, entries, orgId: "org1", timeZone: "America/New_York", ...over });

  it("four cards, and the seat's name fills the 'Callers hear' line live", async () => {
    const w = await sheet();
    expect(w.findAll("[data-kind]").map((c) => c.attributes("data-kind"))).toEqual(["board_seat", "member", "number", "voicemail"]);
    expect(w.text()).toContain("Rings whoever holds the seat, even after an election.");
    expect(w.get("[data-testid=phone-hear]").text()).toBe('Callers hear: "For the board president, press 1."');
    await w.get("[data-seat=treasurer] input").setValue(true);
    await flushPromises();
    expect(w.get("[data-testid=phone-hear]").text()).toBe('Callers hear: "For the board treasurer, press 1."');
    await w.get("#phone-choice-label").setValue("the HOA treasurer");
    expect(w.get("[data-testid=phone-hear]").text()).toBe('Callers hear: "For the HOA treasurer, press 1."');
  });

  it("a seat or a person is screened; another number says its own voicemail may pick up", async () => {
    const w = await sheet();
    expect(w.get("[data-testid=phone-screen-note]").text()).toBe("They'll hear who the call is for and press 1 to take it. Their number is never shown to callers.");
    await w.get("[data-kind=member] input").setValue(true);
    expect(w.text()).toContain("Try a job rather than a name, like 'the property manager'.");
    await w.get("[data-kind=number] input").setValue(true);
    await flushPromises();
    expect(w.text()).toContain("If nobody answers there, their own voicemail may pick up, and the message stays with them.");
    expect(w.find("[data-testid=phone-screen-note]").exists()).toBe(false);
  });

  it("a used key says who it swaps with", async () => {
    const w = await sheet({ entry: entries[1] });
    expect(w.find("[data-testid=phone-swap]").exists()).toBe(false);
    (w.findComponent(ChoiceSheet).vm as any).key = 1;
    await flushPromises();
    expect(w.get("[data-testid=phone-swap]").text()).toBe("Swaps with the board president");
    (w.findComponent(ChoiceSheet).vm as any).key = 5;
    await flushPromises();
    expect(w.find("[data-testid=phone-swap]").exists()).toBe(false);
  });

  it("shows each seat's holder, or Nobody right now, by name only", async () => {
    listBoard.mockResolvedValue([
      { title: "president", status: "published", term_start: "2025-01-01", term_end: null, hoa_member: { id: "m1", first_name: "Ana", last_name: "Ruiz" } },
    ]);
    const w = await sheet();
    await flushPromises();
    expect(w.get("[data-seat=president]").text()).toContain("Ana Ruiz");
    expect(w.get("[data-seat=treasurer]").text()).toContain("Nobody right now");
    expect(JSON.stringify(listBoard.mock.calls)).not.toMatch(/phone/);
    expect(JSON.stringify(listMembers.mock.calls)).not.toMatch(/phone/);
  });

  it("saving sends the key, name, state and who; an error shows the route's sentence", async () => {
    const w = await sheet();
    api.addEntry.mockRejectedValueOnce(refusal("All nine keys are in use.", "menu_full"));
    await w.get("#phone-choice-form").trigger("submit");
    await flushPromises();
    expect(w.get("[data-testid=phone-choice-error]").text()).toBe("All nine keys are in use.");
    api.addEntry.mockResolvedValueOnce({ entries });
    await w.get("#phone-choice-form").trigger("submit");
    await flushPromises();
    expect(api.addEntry).toHaveBeenLastCalledWith({ key: 3, label: "the board president", active: true, target: { kind: "board_seat", title: "president" } });
    expect(toast.success).toHaveBeenCalledWith("Choice added");
    expect(w.findComponent(ChoiceSheet).emitted("saved")).toBeTruthy();
  });

  it("Remove choice asks first, in the spec's words", async () => {
    const w = await sheet({ entry: entries[0] });
    api.removeEntry.mockResolvedValue({ entries: [] });
    await w.get("[data-phone-remove]").trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledWith({ title: "Remove 'the board president'?", body: "Callers won't hear this choice anymore.", confirmLabel: "Remove", destructive: true });
    expect(api.removeEntry).toHaveBeenCalledWith("e1");
    expect(toast.success).toHaveBeenCalledWith("Choice removed");
  });
});

describe("greeting and hours (§14.6)", () => {
  it("the default greeting is the placeholder; the counter shows from 250", async () => {
    const w = await mounted(Greeting, { line: lineOf() });
    expect(w.get("#phone-greeting").attributes("placeholder")).toBe("Thank you for calling Elm Court.");
    expect(w.find("[data-testid=phone-greeting-count]").exists()).toBe(false);
    await w.get("#phone-greeting").setValue("x".repeat(250));
    expect(w.get("[data-testid=phone-greeting-count]").text()).toBe("250/300");
    expect(w.text()).toContain("The menu is read right after this.");
  });

  it("quiet hours: the switch reveals From, To, the community's zone and the after-hours text", async () => {
    const w = await mounted(Greeting, { line: lineOf() });
    expect(w.find("[data-testid=phone-quiet-fields]").exists()).toBe(false);
    await w.get("#phone-quiet").trigger("click");
    expect(w.get("[data-testid=phone-quiet-fields]").text()).toContain("Every day, in your community's time (Eastern)");
    expect(w.text()).not.toContain("Ends the next morning");
    await w.get("#phone-quiet-start").setValue("21:00");
    await w.get("#phone-quiet-end").setValue("07:00");
    expect(w.text()).toContain("Ends the next morning");
    expect(w.get("#phone-after-hours").attributes("placeholder")).toBe("We're closed right now.");
  });

  it("Save sends the texts (empty is the default), says Saved, and hands back the state", async () => {
    const w = await mounted(Greeting, { line: lineOf() });
    api.patchLine.mockResolvedValue(stateOf());
    await w.get("#phone-greeting").setValue("Welcome to Elm Court.");
    await w.get("form").trigger("submit");
    await flushPromises();
    expect(api.patchLine).toHaveBeenCalledWith({ greeting: "Welcome to Elm Court.", afterHours: null, quiet: { enabled: false, start: null, end: null } });
    expect(toast.success).toHaveBeenCalledWith("Saved");
    expect(w.findComponent(Greeting).emitted("saved")).toHaveLength(1);
  });

  it("a reread after another section's save keeps what is half typed; a changed greeting still shows", async () => {
    const props = reactive({ line: lineOf() });
    const w = await mounted(Greeting, props);
    const shown = () => (w.get("#phone-greeting").element as HTMLTextAreaElement).value;
    await w.get("#phone-greeting").setValue("Half typed");
    props.line = lineOf({ showOnSite: true });
    await flushPromises();
    expect(shown()).toBe("Half typed");
    props.line = lineOf({ greeting: "Saved elsewhere" });
    await flushPromises();
    expect(shown()).toBe("Saved elsewhere");
  });

  it("a refused save shows the route's sentence", async () => {
    const w = await mounted(Greeting, { line: lineOf() });
    api.patchLine.mockRejectedValue(refusal("The start and end can't be the same.", "quiet_hours", 400));
    await w.get("form").trigger("submit");
    await flushPromises();
    expect(w.get("[data-testid=phone-greeting-error]").text()).toBe("The start and end can't be the same.");
  });
});

describe("voice (§14.7)", () => {
  it("custom voice off: the standard voice, four custom ones with Play, and the offer", async () => {
    const w = await mounted(Voice, { line: lineOf(), voiceOn: false });
    expect(w.get("[data-voice=standard]").text()).toContain("Included. Call your number to hear it.");
    expect(w.findAll("[data-voice-play]")).toHaveLength(4);
    expect(w.get("[data-testid=phone-voice-offer]").text()).toBe("Custom voice · $6 a monthListen first. Your greeting and menu are recorded in the voice you pick.");
    expect(w.find("[data-phone-voice-off]").exists()).toBe(false);
  });

  it("choosing one asks to add the custom voice first, then adds it and saves the voice", async () => {
    const w = await mounted(Voice, { line: lineOf(), voiceOn: false });
    api.setAddon.mockResolvedValue({ addon: "phone_voice", enabled: true, addons: { phone_line: true, phone_voice: true }, held: null });
    api.patchLine.mockResolvedValue(stateOf());
    await w.get("[data-voice-use=us-woman]").trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledWith({ title: "Add a custom voice?", body: "$6 a month is added to your subscription today. You can turn it off any time.", confirmLabel: "Add custom voice" });
    expect(api.setAddon).toHaveBeenCalledWith("phone_voice", true);
    expect(api.patchLine).toHaveBeenCalledWith({ voice: "us-woman" });
    expect(toast.success).toHaveBeenCalledWith("Voice changed");
  });

  it("declining the offer changes nothing", async () => {
    const w = await mounted(Voice, { line: lineOf(), voiceOn: false });
    confirmMock.mockResolvedValueOnce(false);
    await w.get("[data-voice-use=gb-man]").trigger("click");
    await flushPromises();
    expect(api.setAddon).not.toHaveBeenCalled();
    expect(api.patchLine).not.toHaveBeenCalled();
  });

  it("custom voice on: choosing saves without asking; Turn off custom voice asks, in the spec's words", async () => {
    const line = lineOf({ voice: { choice: "us-woman", inUse: "custom", failed: [] } });
    const w = await mounted(Voice, { line, voiceOn: true });
    expect(w.get("[data-voice=us-woman] [data-voice-current]").text()).toBe("In use");
    api.patchLine.mockResolvedValue(stateOf());
    await w.get("[data-voice-use=gb-man]").trigger("click");
    await flushPromises();
    expect(confirmMock).not.toHaveBeenCalled();
    expect(api.patchLine).toHaveBeenCalledWith({ voice: "gb-man" });

    api.setAddon.mockResolvedValue({ addon: "phone_voice", enabled: false, addons: { phone_line: true, phone_voice: false }, held: null });
    api.state.mockResolvedValue(stateOf());
    await w.get("[data-phone-voice-off]").trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledWith({ title: "Go back to the standard voice?", body: "Your recordings are kept in case you turn it back on.", confirmLabel: "Turn off", destructive: true });
    expect(api.setAddon).toHaveBeenCalledWith("phone_voice", false);
    // The chosen voice stays saved for when it is turned back on.
    expect(api.patchLine).not.toHaveBeenCalledWith({ voice: "standard" });
  });

  it("prompts that fell back to the standard voice: a notice and Try again", async () => {
    const line = lineOf({ voice: { choice: "us-woman", inUse: "custom", failed: ["greeting", "after_hours"] } });
    const w = await mounted(Voice, { line, voiceOn: true });
    const notice = w.get("[data-testid=phone-voice-failed]");
    expect(notice.text()).toContain("Some lines are using the standard voice");
    expect(notice.text()).toContain("We couldn't record 2 of them. Calls still work.");
    api.renderVoice.mockResolvedValue(stateOf());
    await w.get("[data-phone-retry-voice]").trigger("click");
    await flushPromises();
    expect(api.renderVoice).toHaveBeenCalledTimes(1);
    expect(w.findComponent(Voice).emitted("saved")).toHaveLength(1);
  });

  it("no notice while the custom voice is off, even if old prompts failed", async () => {
    const w = await mounted(Voice, { line: lineOf({ voice: { choice: "us-woman", inUse: "standard", failed: ["greeting"] } }), voiceOn: false });
    expect(w.find("[data-testid=phone-voice-failed]").exists()).toBe(false);
  });
});

describe("calls (§14.9)", () => {
  const admin = (calls: unknown[], more = false) => api.calls.mockResolvedValue({ calls, more });

  it("each outcome in its own words", async () => {
    admin([
      callOf({ id: "c1", outcome: "answered", label: "the board president", duration: 240 }),
      callOf({ id: "c2", outcome: "missed", label: "the property manager" }),
      callOf({ id: "c3", outcome: "missed" }),
      callOf({ id: "c4", outcome: "blocked" }),
      callOf({ id: "c5", outcome: "voicemail", voicemail: { duration: 42, heardAt: null, forName: null, message: { transcript: "Hi.", status: "completed" } } }),
    ]);
    const w = await mounted(Calls, { scope: "admin" });
    const text = (id: string) => w.get(`[data-call=${id}]`).text();
    expect(text("c1")).toContain("Answered · the board president · 4 min");
    expect(text("c2")).toContain("Missed · the property manager");
    expect(text("c3")).toContain("Missed");
    expect(text("c4")).toContain("Missed · monthly limit reached");
    expect(text("c5")).toContain("Voicemail · 0:42");
    expect(w.get("[data-call=c5] [data-status]").attributes("data-status")).toBe("ok");
  });

  it("someone else's voicemail is a row with no transcript and no player", async () => {
    admin([
      callOf({
        id: "c6",
        outcome: "voicemail",
        voicemail: { duration: 30, heardAt: null, forName: "Ana Ruiz", message: null },
      }),
    ]);
    const w = await mounted(Calls, { scope: "admin" });
    const row = w.get("[data-call=c6]");
    expect(row.text()).toContain("Voicemail · 0:30");
    expect(w.get("[data-testid=phone-not-yours]").text()).toBe("For Ana Ruiz. Only they can hear it.");
    expect(row.find("button").exists()).toBe(false);
    await row.trigger("click");
    expect(w.find("audio").exists()).toBe(false);
    expect(w.find("[data-testid=phone-transcript]").exists()).toBe(false);
    expect(w.find("[data-call-detail]").exists()).toBe(false);
  });

  it("a voicemail you may hear opens to the player, transcript, note and Call back; playing marks it heard", async () => {
    admin([callOf({ id: "c7", outcome: "voicemail", from: "(510) 555-0199", voicemail: { duration: 42, heardAt: null, forName: null, message: { transcript: "Our gate is stuck.", status: "completed" } } })]);
    const w = await mounted(Calls, { scope: "admin" });
    await w.get("[data-call=c7] button").trigger("click");
    const d = w.get("[data-call-detail=c7]");
    expect(d.get("audio").attributes("src")).toBe("/api/org/phone/calls/c7/recording?orgId=org1");
    expect(d.get("[data-testid=phone-transcript]").text()).toBe("Our gate is stuck.");
    expect(d.text()).toContain("Written out by a computer, so some words may be wrong.");
    expect(d.get("[data-phone-call-back]").attributes("href")).toBe("tel:+15105550199");
    api.heard.mockResolvedValue({ heardAt: "2026-12-15T10:00:00Z" });
    await d.get("audio").trigger("play");
    await flushPromises();
    expect(api.heard).toHaveBeenCalledWith("c7");
    expect(w.find("[data-call=c7] [data-status]").exists() && w.get("[data-call=c7] [data-status]").attributes("data-status")).toBeFalsy();
  });

  it("pending, failed and a player that cannot load", async () => {
    admin([
      callOf({ id: "p", outcome: "voicemail", voicemail: { duration: 9, heardAt: "x", forName: null, message: { transcript: null, status: "pending" } } }),
      callOf({ id: "f", outcome: "voicemail", voicemail: { duration: 9, heardAt: "x", forName: null, message: { transcript: null, status: "failed" } } }),
    ]);
    const w = await mounted(Calls, { scope: "admin" });
    await w.get("[data-call=p] button").trigger("click");
    expect(w.get("[data-call-detail=p]").text()).toContain("Writing out the message…");
    await w.get("[data-call=f] button").trigger("click");
    await flushPromises();
    expect(w.get("[data-call-detail=f]").text()).toContain("We couldn't write this one out.");
    await w.get("[data-call-detail=f] audio").trigger("error");
    expect(w.get("[data-testid=phone-player-error]").text()).toContain("We couldn't load this message.");
    await w.get("[data-phone-player-retry]").trigger("click");
    expect(w.find("[data-call-detail=f] audio").exists()).toBe(true);
  });

  it("empty: No calls yet, and No voicemails under the Voicemail filter", async () => {
    admin([]);
    const w = await mounted(Calls, { scope: "admin" });
    expect(w.text()).toContain("No calls yet");
    expect(w.text()).toContain("Calls to your number show up here.");
    await w.get("[data-tab=voicemail]").trigger("click");
    await flushPromises();
    expect(api.calls).toHaveBeenLastCalledWith(1, "voicemail");
    expect(w.text()).toContain("No voicemails");
  });

  it("Show more reads the next 50", async () => {
    api.calls.mockResolvedValueOnce({ calls: [callOf({ id: "a" })], more: true });
    const w = await mounted(Calls, { scope: "admin" });
    api.calls.mockResolvedValueOnce({ calls: [callOf({ id: "b" })], more: false });
    await w.get("[data-phone-show-more]").trigger("click");
    await flushPromises();
    expect(api.calls).toHaveBeenLastCalledWith(2, "all");
    expect(w.findAll("[data-call]")).toHaveLength(2);
    expect(w.find("[data-phone-show-more]").exists()).toBe(false);
  });

  it("a list that will not load offers Try again", async () => {
    api.calls.mockRejectedValueOnce(new Error("down"));
    const w = await mounted(Calls, { scope: "admin" });
    expect(w.text()).toContain("We couldn't load your calls.");
    admin([callOf({ id: "z" })]);
    await button(w, "Try again").trigger("click");
    await flushPromises();
    expect(w.find("[data-call=z]").exists()).toBe(true);
  });
});
