import { describe, expect, it } from "vitest";
import {
  busyDoc, defaultGreeting, dialDoc, emptyResponse, entryPromptKey, entryPromptText, escapeXml, failureDoc, hangupDoc, menuDoc, notInServiceDoc,
  notTakingCallsDoc, promptTexts, PROMPTS, say, screenDoc, STANDARD_VOICE, twilioUrl, voicemailDoc, voicemailDoneDoc,
} from "#core/shared/phone/twiml";

const base = "https://app.test/api/twilio";
const lineId = "11111111-1111-1111-1111-111111111111";
const callId = "22222222-2222-2222-2222-222222222222";

describe("escaping", () => {
  it("escapes markup and quotes and strips control characters", () => {
    expect(escapeXml(`<b> & "q" 'a'\u0007\u0000x\u001b`)).toBe("&lt;b&gt; &amp; &quot;q&quot; &apos;a&apos;x");
    expect(escapeXml("a\nb\tc")).toBe("a b c");
  });
  it("a hostile label cannot break out of a Say", () => {
    const label = `Bob <Hangup/> & "Co"\u0007`;
    const xml = say(entryPromptText(label, 2));
    expect(xml).toBe(`<Say voice="Polly.Joanna-Neural" language="en-US">For Bob &lt;Hangup/&gt; &amp; &quot;Co&quot;, press 2.</Say>`);
    const screen = screenDoc({ base, lineId, callId, label, community: "A&B <Court>" });
    expect(screen).not.toContain("<Hangup/> &");
    expect(screen).toContain("A&amp;B &lt;Court&gt;");
    expect(screen.match(/<Hangup\/>/g)).toHaveLength(1);
  });
  it("writes & in URLs as &amp;", () => {
    expect(twilioUrl(base, "handle-key", { line: lineId, try: 2 })).toBe(`${base}/handle-key?line=${lineId}&amp;try=2`);
    expect(twilioUrl(`${base}/`, "x", { a: "b c&d" })).toBe(`${base}/x?a=b%20c%26d`);
    expect(twilioUrl(base, "x", { a: null })).toBe(`${base}/x`);
  });
  it("uses the standard voice", () => {
    expect(STANDARD_VOICE).toEqual({ voice: "Polly.Joanna-Neural", language: "en-US" });
  });
});

describe("words", () => {
  it("default greeting and prompt texts", () => {
    expect(defaultGreeting("Elm Court")).toBe("Thank you for calling Elm Court.");
    expect(promptTexts({ community: "Elm Court", entries: [{ id: "e1", key: 1, label: "the board president" }] })).toMatchInlineSnapshot(`
      {
        "after_hours": "Our phone line is closed right now. Please leave a message after the tone, and someone will get back to you.",
        "blocked": "No one can take calls right now. Please leave a message after the tone.",
        "connecting": "Please hold while we connect your call.",
        "entry:e1": "For the board president, press 1.",
        "greeting": "Thank you for calling Elm Court.",
        "leave_message": "Please leave a message after the tone. When you're done, hang up or press pound.",
        "menu_stay": "Or stay on the line to leave a message for the board.",
        "no_answer": "No one is available to take your call. Please leave a message after the tone.",
        "no_message": "We didn't get a message. Goodbye.",
        "saved": "Thank you. Your message has been saved. Goodbye.",
        "wrong_key": "That isn't one of the choices.",
      }
    `);
    expect(entryPromptKey("e1")).toBe("entry:e1");
    expect(PROMPTS.saved).toBe("Thank you. Your message has been saved. Goodbye.");
  });
  it("custom greeting wins when set", () => {
    const t = promptTexts({ community: "Elm Court", greeting: " Hi there ", afterHours: "Closed.", entries: [] });
    expect(t.greeting).toBe("Hi there");
    expect(t.after_hours).toBe("Closed.");
  });
});

describe("documents (spec 6)", () => {
  it("the refused-signature and empty documents", () => {
    expect(emptyResponse()).toMatchInlineSnapshot(`"<?xml version="1.0" encoding="UTF-8"?><Response/>"`);
    expect(hangupDoc()).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Hangup/>
      </Response>"
    `);
  });
  it("not in service, not taking calls, our own failure", () => {
    expect(notInServiceDoc()).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Say voice="Polly.Joanna-Neural" language="en-US">This number is not in service. Goodbye.</Say>
        <Hangup/>
      </Response>"
    `);
    expect(notTakingCallsDoc()).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Say voice="Polly.Joanna-Neural" language="en-US">This number is not taking calls right now. Goodbye.</Say>
        <Hangup/>
      </Response>"
    `);
    expect(failureDoc()).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Say voice="Polly.Joanna-Neural" language="en-US">Sorry, something went wrong. Please call again in a few minutes. Goodbye.</Say>
        <Hangup/>
      </Response>"
    `);
  });
  it("busy", () => {
    expect(busyDoc()).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Reject reason="busy"/>
      </Response>"
    `);
  });
  it("menu: greeting, entries, stay (6.2 check 8)", () => {
    expect(
      menuDoc({
        base, lineId, tryNo: 1,
        lead: [{ say: "Thank you for calling Elm Court." }],
        entries: [{ say: "For the board president, press 1." }, { play: "https://app.test/api/phone/audio/f1?e=1&s=abc" }],
        stay: { say: PROMPTS.menu_stay },
      }),
    ).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Say voice="Polly.Joanna-Neural" language="en-US">Thank you for calling Elm Court.</Say>
        <Gather input="dtmf" numDigits="1" timeout="6" finishOnKey=""
                action="https://app.test/api/twilio/handle-key?line=11111111-1111-1111-1111-111111111111&amp;try=1" method="POST">
          <Say voice="Polly.Joanna-Neural" language="en-US">For the board president, press 1.</Say>
          <Play>https://app.test/api/phone/audio/f1?e=1&amp;s=abc</Play>
          <Say voice="Polly.Joanna-Neural" language="en-US">Or stay on the line to leave a message for the board.</Say>
        </Gather>
        <Redirect method="POST">https://app.test/api/twilio/handle-key?line=11111111-1111-1111-1111-111111111111&amp;try=1&amp;none=1</Redirect>
      </Response>"
    `);
  });
  it("menu again after a wrong key", () => {
    expect(
      menuDoc({ base, lineId, tryNo: 2, lead: [{ say: PROMPTS.wrong_key }], entries: [{ say: "For the office, press 2." }], stay: { say: PROMPTS.menu_stay } }),
    ).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Say voice="Polly.Joanna-Neural" language="en-US">That isn&apos;t one of the choices.</Say>
        <Gather input="dtmf" numDigits="1" timeout="6" finishOnKey=""
                action="https://app.test/api/twilio/handle-key?line=11111111-1111-1111-1111-111111111111&amp;try=2" method="POST">
          <Say voice="Polly.Joanna-Neural" language="en-US">For the office, press 2.</Say>
          <Say voice="Polly.Joanna-Neural" language="en-US">Or stay on the line to leave a message for the board.</Say>
        </Gather>
        <Redirect method="POST">https://app.test/api/twilio/handle-key?line=11111111-1111-1111-1111-111111111111&amp;try=2&amp;none=1</Redirect>
      </Response>"
    `);
  });
  it("voicemail with a greeting first (blocked month, no choices)", () => {
    expect(voicemailDoc({ base, lineId, lead: [{ say: "Thank you for calling Elm Court." }], prompt: { say: PROMPTS.blocked } })).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Say voice="Polly.Joanna-Neural" language="en-US">Thank you for calling Elm Court.</Say>
        <Say voice="Polly.Joanna-Neural" language="en-US">No one can take calls right now. Please leave a message after the tone.</Say>
        <Record maxLength="115" timeout="5" finishOnKey="#" playBeep="true" trim="trim-silence"
                action="https://app.test/api/twilio/voicemail-complete?line=11111111-1111-1111-1111-111111111111" method="POST"
                transcribe="true" transcribeCallback="https://app.test/api/twilio/transcription?line=11111111-1111-1111-1111-111111111111"/>
      </Response>"
    `);
  });
  it("voicemail without a greeting (quiet hours, wrong keys, no answer)", () => {
    expect(voicemailDoc({ base, lineId, prompt: { say: PROMPTS.no_answer } })).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Say voice="Polly.Joanna-Neural" language="en-US">No one is available to take your call. Please leave a message after the tone.</Say>
        <Record maxLength="115" timeout="5" finishOnKey="#" playBeep="true" trim="trim-silence"
                action="https://app.test/api/twilio/voicemail-complete?line=11111111-1111-1111-1111-111111111111" method="POST"
                transcribe="true" transcribeCallback="https://app.test/api/twilio/transcription?line=11111111-1111-1111-1111-111111111111"/>
      </Response>"
    `);
    expect(voicemailDoc({ base, lineId, prompt: { play: "https://app.test/a?e=1&s=2" } })).toContain("<Play>https://app.test/a?e=1&amp;s=2</Play>");
  });
  it("after the recording: saved, or nothing recorded", () => {
    expect(voicemailDoneDoc({ say: PROMPTS.saved })).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Say voice="Polly.Joanna-Neural" language="en-US">Thank you. Your message has been saved. Goodbye.</Say>
        <Hangup/>
      </Response>"
    `);
    expect(voicemailDoneDoc({ say: PROMPTS.no_message })).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Say voice="Polly.Joanna-Neural" language="en-US">We didn&apos;t get a message. Goodbye.</Say>
        <Hangup/>
      </Response>"
    `);
  });
  it("dial a screened person (6.3)", () => {
    expect(dialDoc({ base, lineId, callId, hold: { say: PROMPTS.connecting }, callerId: "+15551230142", number: "+15559870143", screened: true })).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Say voice="Polly.Joanna-Neural" language="en-US">Please hold while we connect your call.</Say>
        <Dial timeout="25" answerOnBridge="true" timeLimit="3600" callerId="+15551230142"
              action="https://app.test/api/twilio/dial-complete?line=11111111-1111-1111-1111-111111111111" method="POST">
          <Number url="https://app.test/api/twilio/screen?line=11111111-1111-1111-1111-111111111111&amp;call=22222222-2222-2222-2222-222222222222" method="POST"
                  statusCallback="https://app.test/api/twilio/leg-status?line=11111111-1111-1111-1111-111111111111&amp;call=22222222-2222-2222-2222-222222222222" statusCallbackMethod="POST"
                  statusCallbackEvent="answered completed">+15559870143</Number>
        </Dial>
      </Response>"
    `);
  });
  it("dial another number: not screened, no url", () => {
    const xml = dialDoc({ base, lineId, callId, hold: { say: PROMPTS.connecting }, callerId: "+15550100100", number: "+15559870199", screened: false });
    expect(xml).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Say voice="Polly.Joanna-Neural" language="en-US">Please hold while we connect your call.</Say>
        <Dial timeout="25" answerOnBridge="true" timeLimit="3600" callerId="+15550100100"
              action="https://app.test/api/twilio/dial-complete?line=11111111-1111-1111-1111-111111111111" method="POST">
          <Number statusCallback="https://app.test/api/twilio/leg-status?line=11111111-1111-1111-1111-111111111111&amp;call=22222222-2222-2222-2222-222222222222" statusCallbackMethod="POST"
                  statusCallbackEvent="answered completed">+15559870199</Number>
        </Dial>
      </Response>"
    `);
    expect(xml).not.toContain(" url=");
    expect(xml).not.toContain('method="POST">+');
  });
  it("dial another number when the call row could not be written: no url, no status callback", () => {
    const xml = dialDoc({ base, lineId, callId: null, hold: { say: PROMPTS.connecting }, callerId: "+15550100100", number: "+15559870199", screened: false });
    expect(xml).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Say voice="Polly.Joanna-Neural" language="en-US">Please hold while we connect your call.</Say>
        <Dial timeout="25" answerOnBridge="true" timeLimit="3600" callerId="+15550100100"
              action="https://app.test/api/twilio/dial-complete?line=11111111-1111-1111-1111-111111111111" method="POST">
          <Number>+15559870199</Number>
        </Dial>
      </Response>"
    `);
    expect(xml).not.toContain("statusCallback");
  });
  it("a screened choice cannot be dialed without a call row", () => {
    expect(() => dialDoc({ base, lineId, callId: null, hold: { say: "x" }, callerId: "+15550100100", number: "+15559870199", screened: true })).toThrow();
  });
  it("what the person hears (6.4), twice, one second apart", () => {
    expect(screenDoc({ base, lineId, callId, label: "the board president", community: "Elm Court" })).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <Response>
        <Gather input="dtmf" numDigits="1" timeout="4" finishOnKey=""
                action="https://app.test/api/twilio/screen-result?line=11111111-1111-1111-1111-111111111111&amp;call=22222222-2222-2222-2222-222222222222" method="POST">
          <Say voice="Polly.Joanna-Neural" language="en-US">A call for the board president, from the Elm Court phone line. Press 1 to take it.</Say>
          <Pause length="1"/>
          <Say voice="Polly.Joanna-Neural" language="en-US">A call for the board president, from the Elm Court phone line. Press 1 to take it.</Say>
        </Gather>
        <Hangup/>
      </Response>"
    `);
  });
});
