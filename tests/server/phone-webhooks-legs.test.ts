/**
 * The rest of the webhooks: the person's leg, the end of the forward, the recording and the
 * callbacks (docs/spec-phone-line.md §6.4 to §6.9, §16 PH.6). Signed for real; Directus is a fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER, CALL_SID, LINE, ORG, RECORDING_SID, SUB_SID, calls, db, faults, post, seedPhoneWorld, stubEventGlobals, theCall, writes } from "./__fixtures__/phone-calls-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/phone-calls-db")).sdkMock);
const h = vi.hoisted(() => ({ failMember: false, beforeTranscript: null as null | (() => void) }));
vi.mock("#core/server/utils/directus-graphql", async () => ({
  readItemsBatch: async (specs: any) => {
    if (h.failMember && specs.member) throw new Error("member read failed");
    if (specs.call?.fields?.includes("transcription")) h.beforeTranscript?.();
    return (await import("./__fixtures__/phone-calls-db")).fakeBatch(specs);
  },
}));
const deliverVoicemail = vi.fn(async (_id: string) => {});
vi.mock("#core/server/utils/phone-notify", () => ({ deliverVoicemail: (id: string) => deliverVoicemail(id), notifyPhoneUsage: async () => {} }));
const refreshUsage = vi.fn(async (..._a: unknown[]) => null);
vi.mock("#core/server/utils/phone-account", async (orig) => ({ ...(await orig<any>()), refreshUsage: (...a: unknown[]) => refreshUsage(...a) }));

stubEventGlobals();
const screen = (await import("#core/server/api/twilio/screen.post")).default as any;
const screenResult = (await import("#core/server/api/twilio/screen-result.post")).default as any;
const dialComplete = (await import("#core/server/api/twilio/dial-complete.post")).default as any;
const legStatus = (await import("#core/server/api/twilio/leg-status.post")).default as any;
const voicemailComplete = (await import("#core/server/api/twilio/voicemail-complete.post")).default as any;
const transcription = (await import("#core/server/api/twilio/transcription.post")).default as any;
const usageTrigger = (await import("#core/server/api/twilio/usage-trigger.post")).default as any;

const LEG_SID = `CA${"9".repeat(32)}`;
let logged: string[];

/** A call row as `handle-key` leaves it for a ringing choice. */
function seedCall(over: Record<string, unknown> = {}) {
  db.rows("phone_calls").push({ id: "call-1", organization: ORG, line: LINE, call_sid: CALL_SID, from_number: CALLER, outcome: "missed", ...over });
}
const seat = { entry: "President", entry_label: "President", board_title: "president", routed_member: "m-1" };
const office = { entry: "Office", entry_label: "Office" };

beforeEach(() => {
  h.failMember = false;
  h.beforeTranscript = null;
  seedPhoneWorld();
  stubEventGlobals();
  deliverVoicemail.mockClear();
  refreshUsage.mockClear();
  logged = [];
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(" ")));
});
afterEach(() => vi.restoreAllMocks());

const q = { line: LINE, call: "call-1" };
const leg = (f: Record<string, string> = {}) => ({ CallSid: LEG_SID, ...f });
const dc = (f: Record<string, string> = {}) => post(dialComplete, "dial-complete", { line: LINE }, { CallSid: CALL_SID, ...f });
const ls = (f: Record<string, string>) => post(legStatus, "leg-status", q, leg(f));

describe("screen (§6.4)", () => {
  it("tells the person who the call is for, twice, in the standard voice, and asks for 1", async () => {
    seedCall(seat);
    const a = await post(screen, "screen", q, leg());
    expect(a.body.match(/A call for President, from the Elm Court phone line\. Press 1 to take it\./g)).toHaveLength(2);
    expect(a.body).toContain('<Pause length="1"/>');
    expect(a.body).toContain("screen-result?line=line-1&amp;call=call-1");
    expect(a.body).toContain("<Hangup/>");
    expect(writes).toHaveLength(0);
  });

  it("hangs up on a row that is missing, another line's or another community's, and never says the caller's apology", async () => {
    seedCall({ ...seat, line: "line-2" });
    for (const query of [{ line: LINE, call: "call-1" }, { line: LINE, call: "nope" }, { line: LINE }]) {
      const a = await post(screen, "screen", query, leg());
      expect(a.body).toContain("<Hangup/>");
      expect(a.body).not.toContain("<Say");
    }
    db.rows("phone_calls")[0].line = LINE;
    db.rows("phone_calls")[0].organization = "org-2";
    expect((await post(screen, "screen", q, leg())).body).not.toContain("<Say");
  });

  it("hangs up that leg, and does not apologise to them, when Directus fails", async () => {
    seedCall(seat);
    faults.failBatch = true;
    const a = await post(screen, "screen", q, leg());
    expect(a.status).toBe(200);
    expect(a.body).toContain("<Hangup/>");
    expect(a.body).not.toContain("Sorry");
    expect(a.body).not.toContain("<Say");
  });
});

describe("screen-result (§6.5)", () => {
  it("1 records acceptance and answers an empty document so Twilio connects the two", async () => {
    seedCall(seat);
    const a = await post(screenResult, "screen-result", q, leg({ Digits: "1" }));
    expect(a.body).toContain("<Response/>");
    expect(theCall().accepted_at).toBeTruthy();
    expect(writes).toHaveLength(1);
  });

  it("anything else hangs up and writes nothing", async () => {
    seedCall(seat);
    for (const Digits of ["2", "11", "", "#"]) {
      const a = await post(screenResult, "screen-result", q, leg(Digits ? { Digits } : {}));
      expect(a.body).toContain("<Hangup/>");
    }
    expect(theCall().accepted_at).toBeUndefined();
    expect(writes).toHaveLength(0);
  });

  it("a row that is not this line's is never written", async () => {
    seedCall({ ...seat, line: "line-2" });
    const a = await post(screenResult, "screen-result", q, leg({ Digits: "1" }));
    expect(a.body).toContain("<Hangup/>");
    expect(theCall().accepted_at).toBeUndefined();
  });

  it("a failed write still lets the call connect, and says nothing to the person", async () => {
    seedCall(seat);
    faults.failUpdate = true;
    const a = await post(screenResult, "screen-result", q, leg({ Digits: "1" }));
    expect(a.status).toBe(200);
    expect(a.body).toContain("<Response/>");
    expect(a.body).not.toContain("Sorry");
  });
});

describe("dial-complete (§6.6)", () => {
  it("a seat's person who pressed 1: answered, with the duration, and the caller is hung up on", async () => {
    seedCall({ ...seat, accepted_at: "2026-12-16T12:00:00Z" });
    const a = await dc({ DialCallStatus: "completed", DialCallDuration: "61", DialBridged: "true" });
    expect(a.body).toContain("<Hangup/>");
    expect(a.body).not.toContain("<Record");
    expect(theCall()).toMatchObject({ outcome: "answered", duration: 61 });
  });

  it("a carrier voicemail that answered (completed, no key) goes to voicemail, heard by the person", async () => {
    seedCall(seat);
    const a = await dc({ DialCallStatus: "completed", DialCallDuration: "20", DialBridged: "false" });
    expect(a.body).toContain("No one is available to take your call.");
    expect(a.body).toContain("<Record ");
    expect(theCall()).toMatchObject({ outcome: "missed", voicemail_for: "person" });
  });

  it("no answer, busy, failed and canceled all go to voicemail", async () => {
    for (const DialCallStatus of ["no-answer", "busy", "failed", "canceled"]) {
      db.rows("phone_calls").length = 0;
      seedCall(seat);
      expect((await dc({ DialCallStatus })).body).toContain("<Record ");
      expect(theCall().outcome).toBe("missed");
    }
  });

  it("a person with no sign-in: voicemail for admins", async () => {
    db.rows("hoa_members")[0].user = null;
    seedCall(seat);
    await dc({ DialCallStatus: "no-answer" });
    expect(theCall().voicemail_for).toBe("admins");
  });

  it("an office is not screened: completed is answered; no answer is a voicemail for admins", async () => {
    seedCall(office);
    expect((await dc({ DialCallStatus: "completed", DialCallDuration: "30" })).body).toContain("<Hangup/>");
    expect(theCall()).toMatchObject({ outcome: "answered", duration: 30 });
    db.rows("phone_calls").length = 0;
    seedCall(office);
    const b = await dc({ DialCallStatus: "no-answer" });
    expect(b.body).toContain("<Record ");
    expect(theCall()).toMatchObject({ outcome: "missed", voicemail_for: "admins" });
  });

  it("a seat's person who pressed 1 but whose acceptance was not written is still answered: the legs were bridged", async () => {
    seedCall(seat);
    const a = await dc({ DialCallStatus: "completed", DialCallDuration: "61", DialBridged: "true" });
    expect(a.body).not.toContain("<Record");
    expect(theCall()).toMatchObject({ outcome: "answered", duration: 61 });
  });

  it("when the person's sign-in cannot be read the voicemail stays private, not for every admin", async () => {
    seedCall(seat);
    h.failMember = true;
    await dc({ DialCallStatus: "no-answer" });
    expect(theCall().voicemail_for).toBe("person");
  });

  it("when the row cannot be read, only what Twilio says was bridged counts", async () => {
    faults.failCallReads = true;
    expect((await dc({ DialCallStatus: "completed", DialBridged: "true" })).body).not.toContain("<Record");
    const b = await dc({ DialCallStatus: "completed", DialBridged: "false" });
    expect(b.body).toContain("<Record ");
  });

  it("when no row was written the choice was an office, so the dial status decides", async () => {
    expect((await dc({ DialCallStatus: "completed" })).body).not.toContain("<Record");
    expect((await dc({ DialCallStatus: "no-answer" })).body).toContain("<Record ");
    expect(calls()).toHaveLength(0);
  });

  it("an answered call is never turned into a voicemail by a late dial-complete", async () => {
    seedCall({ ...seat, accepted_at: "2026-12-16T12:00:00Z", outcome: "answered", duration: 40 });
    await dc({ DialCallStatus: "no-answer" });
    expect(theCall().outcome).toBe("answered");
  });

  it("another community's line is not in service", async () => {
    seedCall(seat);
    expect((await post(dialComplete, "dial-complete", { line: "line-9" }, { CallSid: CALL_SID })).body).toContain("not in service");
  });
});

describe("leg-status (§6.7)", () => {
  it("an office connecting or completing is answered; the duration is written on completed", async () => {
    seedCall(office);
    const a = await ls({ CallStatus: "in-progress" });
    expect(a.status).toBe(204);
    expect(a.body).toBe("");
    expect(theCall()).toMatchObject({ outcome: "answered" });
    expect(theCall().duration).toBeUndefined();
    await ls({ CallStatus: "completed", CallDuration: "75" });
    expect(theCall().duration).toBe(75);
  });

  it("an office leg that never connected is not answered", async () => {
    seedCall(office);
    for (const CallStatus of ["ringing", "no-answer", "busy", "failed"]) await ls({ CallStatus });
    expect(theCall().outcome).toBe("missed");
  });

  it("a screened leg is answered only once they pressed 1 (the carrier voicemail's 'in-progress' does not count)", async () => {
    seedCall(seat);
    await ls({ CallStatus: "in-progress" });
    await ls({ CallStatus: "completed", CallDuration: "20" });
    expect(theCall().outcome).toBe("missed");
    db.rows("phone_calls")[0].accepted_at = "2026-12-16T12:00:00Z";
    await ls({ CallStatus: "completed", CallDuration: "20" });
    expect(theCall()).toMatchObject({ outcome: "answered", duration: 20 });
  });

  it("the caller hanging up first still records `answered` and the duration, with no dial-complete at all", async () => {
    seedCall({ ...seat, accepted_at: "2026-12-16T12:00:00Z" });
    await ls({ CallStatus: "in-progress" });
    await ls({ CallStatus: "completed", CallDuration: "33" });
    expect(theCall()).toMatchObject({ outcome: "answered", duration: 33 });
  });

  it("a late event never changes `answered` or `voicemail`, and never rewrites the duration", async () => {
    seedCall({ ...office, outcome: "answered", duration: 50 });
    await ls({ CallStatus: "completed", CallDuration: "99" });
    expect(theCall()).toMatchObject({ outcome: "answered", duration: 50 });
    db.rows("phone_calls")[0].outcome = "voicemail";
    await ls({ CallStatus: "completed", CallDuration: "99" });
    expect(theCall().outcome).toBe("voicemail");
  });

  it("a row that is not this line's is left alone; a failure is a quiet 204", async () => {
    seedCall({ ...office, line: "line-2" });
    expect((await ls({ CallStatus: "in-progress" })).status).toBe(204);
    expect(theCall().outcome).toBe("missed");
    faults.failBatch = true;
    const a = await ls({ CallStatus: "in-progress" });
    expect(a.status).toBe(204);
    expect(a.body).toBe("");
  });
});

describe("voicemail-complete (§6.8)", () => {
  const done = (f: Record<string, string>) => post(voicemailComplete, "voicemail-complete", { line: LINE }, { CallSid: CALL_SID, From: CALLER, ...f });

  it("3 s is a voicemail: logged, pending a transcript, for admins by default; the caller hears 'saved'", async () => {
    seedCall();
    const a = await done({ RecordingSid: RECORDING_SID, RecordingDuration: "3" });
    expect(a.body).toContain("Thank you. Your message has been saved. Goodbye.");
    expect(a.body).toContain("<Hangup/>");
    expect(theCall()).toMatchObject({ outcome: "voicemail", recording_sid: RECORDING_SID, voicemail_duration: 3, transcription_status: "pending", voicemail_for: "admins" });
    expect(deliverVoicemail).not.toHaveBeenCalled();
  });

  it("2 s, or nothing, is 'we didn't get a message' and leaves the row as it was", async () => {
    seedCall();
    for (const f of [{ RecordingSid: RECORDING_SID, RecordingDuration: "2" }, {}, { RecordingDuration: "40" }]) {
      expect((await done(f)).body).toContain("We didn&apos;t get a message. Goodbye.");
    }
    expect(theCall()).toMatchObject({ outcome: "missed" });
    expect(theCall().recording_sid).toBeUndefined();
    expect(writes).toHaveLength(0);
  });

  it("keeps the person it was for", async () => {
    seedCall({ ...seat, voicemail_for: "person" });
    await done({ RecordingSid: RECORDING_SID, RecordingDuration: "10" });
    expect(theCall().voicemail_for).toBe("person");
  });

  it("a person's or seat's message with no audience written is the person's, not every admin's", async () => {
    seedCall(seat);
    await post(voicemailComplete, "voicemail-complete", { line: LINE }, { CallSid: CALL_SID, RecordingSid: RECORDING_SID, RecordingDuration: "9" });
    expect(theCall().voicemail_for).toBe("person");
  });

  it("a transcript that lands between the read and the write is not put back to pending", async () => {
    seedCall(office);
    h.beforeTranscript = () => Object.assign(theCall()!, { transcription: "Please call me." });
    await post(voicemailComplete, "voicemail-complete", { line: LINE }, { CallSid: CALL_SID, RecordingSid: RECORDING_SID, RecordingDuration: "9" });
    expect(theCall()).toMatchObject({ transcription_status: "completed", outcome: "voicemail" });
    expect(deliverVoicemail).toHaveBeenCalledTimes(1);
  });

  it("a transcript that came first is kept, and the voicemail is delivered now", async () => {
    seedCall({ transcription_status: "completed", transcription: "hello" });
    await done({ RecordingSid: RECORDING_SID, RecordingDuration: "12" });
    expect(theCall()).toMatchObject({ outcome: "voicemail", transcription_status: "completed" });
    expect(deliverVoicemail).toHaveBeenCalledWith("call-1");
  });

  it("a failed transcript that came first is kept too", async () => {
    seedCall({ transcription_status: "failed" });
    await done({ RecordingSid: RECORDING_SID, RecordingDuration: "12" });
    expect(theCall().transcription_status).toBe("failed");
    expect(deliverVoicemail).toHaveBeenCalledTimes(1);
  });

  it("makes the row when none exists; the same webhook twice makes one", async () => {
    await done({ RecordingSid: RECORDING_SID, RecordingDuration: "12" });
    await done({ RecordingSid: RECORDING_SID, RecordingDuration: "12" });
    expect(calls()).toHaveLength(1);
    expect(theCall()).toMatchObject({ outcome: "voicemail", voicemail_for: "admins" });
  });

  it("an answered call keeps `answered`", async () => {
    seedCall({ outcome: "answered" });
    await done({ RecordingSid: RECORDING_SID, RecordingDuration: "12" });
    expect(theCall().outcome).toBe("answered");
  });

  it("another community's line is not in service; a delivery failure never reaches the caller", async () => {
    expect((await post(voicemailComplete, "voicemail-complete", { line: "line-9" }, { CallSid: CALL_SID })).body).toContain("not in service");
    seedCall({ transcription_status: "completed" });
    deliverVoicemail.mockRejectedValueOnce(new Error("boom"));
    const a = await done({ RecordingSid: RECORDING_SID, RecordingDuration: "12" });
    expect(a.body).toContain("has been saved");
  });
});

describe("transcription (§6.9)", () => {
  const tx = (f: Record<string, string>) => post(transcription, "transcription", { line: LINE }, { CallSid: CALL_SID, RecordingSid: RECORDING_SID, ...f });

  it("stores the text trimmed and delivers a voicemail once it is ready", async () => {
    seedCall({ outcome: "voicemail", recording_sid: RECORDING_SID, transcription_status: "pending" });
    const a = await tx({ TranscriptionStatus: "completed", TranscriptionText: "  Hello <b>there</b>  " });
    expect(a.status).toBe(204);
    expect(theCall()).toMatchObject({ transcription: "Hello <b>there</b>", transcription_status: "completed" });
    expect(deliverVoicemail).toHaveBeenCalledWith("call-1");
  });

  it("caps the text at 5,000 characters", async () => {
    seedCall({ outcome: "voicemail" });
    await tx({ TranscriptionStatus: "completed", TranscriptionText: "x".repeat(6000) });
    expect(theCall().transcription).toHaveLength(5000);
  });

  it("a failed status, or empty text, is `failed`, and still delivers", async () => {
    seedCall({ outcome: "voicemail" });
    await tx({ TranscriptionStatus: "failed" });
    expect(theCall()).toMatchObject({ transcription_status: "failed", transcription: null });
    await tx({ TranscriptionStatus: "completed", TranscriptionText: "   " });
    expect(theCall().transcription_status).toBe("failed");
    expect(deliverVoicemail).toHaveBeenCalledTimes(2);
  });

  it("before the recording is logged it is stored but not delivered (voicemail-complete delivers)", async () => {
    seedCall({ outcome: "missed" });
    await tx({ TranscriptionStatus: "completed", TranscriptionText: "early" });
    expect(theCall()).toMatchObject({ transcription: "early", transcription_status: "completed", outcome: "missed" });
    expect(deliverVoicemail).not.toHaveBeenCalled();
  });

  it("another recording's transcript, an unknown call and a Directus failure are ignored with 204", async () => {
    seedCall({ outcome: "voicemail", recording_sid: RECORDING_SID });
    expect((await tx({ RecordingSid: `RE${"3".repeat(32)}`, TranscriptionStatus: "completed", TranscriptionText: "no" })).status).toBe(204);
    expect(theCall().transcription).toBeUndefined();
    expect((await post(transcription, "transcription", { line: LINE }, { CallSid: `CA${"5".repeat(32)}`, TranscriptionStatus: "completed", TranscriptionText: "no" })).status).toBe(204);
    faults.failBatch = true;
    const a = await tx({ TranscriptionStatus: "completed", TranscriptionText: "no" });
    expect(a.status).toBe(204);
    expect(a.body).toBe("");
    expect(deliverVoicemail).not.toHaveBeenCalled();
  });

  it("never logs the transcript or the caller's number", async () => {
    seedCall({ outcome: "voicemail" });
    faults.failUpdate = true;
    await tx({ TranscriptionStatus: "completed", TranscriptionText: "secret words here" });
    expect(logged.join("\n")).not.toContain("secret words");
    expect(logged.join("\n")).not.toContain("5555550199");
  });
});

describe("usage-trigger (§6.9)", () => {
  it("asks Twilio for the figure, forced, and never trusts the value it was sent", async () => {
    const a = await post(usageTrigger, "usage-trigger", {}, { CurrentValue: "999", UsageCategory: "totalprice" });
    expect(a.status).toBe(204);
    expect(refreshUsage).toHaveBeenCalledTimes(1);
    const [org, opts] = refreshUsage.mock.calls[0] as [string, any];
    expect(org).toBe(ORG);
    expect(opts).toMatchObject({ force: true });
    expect(JSON.stringify(opts)).not.toContain("999");
  });

  it("an unknown sub-account is refused", async () => {
    const a = await post(usageTrigger, "usage-trigger", {}, {}, { account: `AC${"e".repeat(32)}` });
    expect(a.status).toBe(403);
    expect(refreshUsage).not.toHaveBeenCalled();
    expect(SUB_SID).toBeTruthy();
  });
});

describe("the one-way outcome rule", () => {
  it("only `answered` and `voicemail` may be written over `missed` or `blocked`, and they never change", async () => {
    const { nextOutcome } = await import("#core/server/utils/phone-calls");
    expect(nextOutcome("missed", "answered")).toBe("answered");
    expect(nextOutcome("blocked", "voicemail")).toBe("voicemail");
    expect(nextOutcome("missed", "blocked")).toBe("missed");
    expect(nextOutcome("blocked", "missed")).toBe("blocked");
    expect(nextOutcome("answered", "voicemail")).toBe("answered");
    expect(nextOutcome("voicemail", "answered")).toBe("voicemail");
    expect(nextOutcome("voicemail", "missed")).toBe("voicemail");
  });
});
