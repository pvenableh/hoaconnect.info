/** An outbound proposal as a letter: only what the payload holds, sanitized, and a clean Copy text. */
import { describe, expect, it } from "vitest";
import { bodyParagraphs, isLetterType, letterFor } from "../../core/shared/ai/letter";

describe("isLetterType", () => {
  it("is the three outbound actions and nothing else", () => {
    for (const t of ["send_email", "post_announcement", "notify_board"]) expect(isLetterType(t)).toBe(true);
    for (const t of ["create_task", "schedule_meeting", "", null, undefined]) expect(isLetterType(t as any)).toBe(false);
    expect(letterFor({ action_type: "create_task", payload: { title: "x" } })).toBeNull();
  });
});

describe("letterFor", () => {
  it("lays an email out as to, subject, body, with the draft note", () => {
    const l = letterFor({
      action_type: "send_email",
      payload: { subject: "Pool opens", body_html: "<p>Hello all,</p><p>The pool opens May 1.</p>", audience: "owners" },
    })!;
    expect(l.to).toBe("Owners");
    expect(l.subject).toBe("Pool opens");
    expect(l.paragraphs).toEqual(["Hello all,", "The pool opens May 1."]);
    expect(l.draftNote).toBe("Approving only saves this as a draft email. It goes out only when a person sends it.");
  });

  it("falls back to all members, as the executor does, for an audience it does not know", () => {
    expect(letterFor({ action_type: "send_email", payload: { subject: "s", body_html: "b", audience: "everyone-ever" } })!.to).toBe("All members");
    expect(letterFor({ action_type: "send_email", payload: { subject: "s", body_html: "b" } })!.to).toBe("All members");
  });

  it("invents no sign-off, count or name: the text is the subject and the body, nothing more", () => {
    const l = letterFor({ action_type: "send_email", payload: { subject: "Hi", body_html: "<p>One line.</p>" } })!;
    expect(l.text).toBe("Subject: Hi\n\nOne line.");
    expect(l.text).not.toMatch(/regards|sincerely|thanks|\d+ (members|residents|recipients)/i);
  });

  it("keeps a sign-off the body itself holds", () => {
    const l = letterFor({ action_type: "send_email", payload: { subject: "Hi", body_html: "<p>Text.</p><p>Warmly,<br>The Board</p>" } })!;
    expect(l.paragraphs).toEqual(["Text.", "Warmly,\nThe Board"]);
  });

  it("reads an announcement and a board note as the draft emails they now make", () => {
    const a = letterFor({ action_type: "post_announcement", payload: { title: "Paving", content: "Roads closed Monday." } })!;
    expect(a.subjectLabel).toBe("Subject");
    expect(a.to).toBe("All members");
    expect(a.paragraphs).toEqual(["Roads closed Monday."]);
    expect(a.draftNote).toBe("Approving only saves this as a draft email to all members. It goes out only when a person sends it.");
    const b = letterFor({ action_type: "notify_board", payload: { subject: "Vote", body: "Please review.\n\nThanks." } })!;
    expect(b.to).toBe("Board members");
    expect(b.paragraphs).toEqual(["Please review.", "Thanks."]);
    expect(b.draftNote).toMatch(/draft email to the board members/);
  });

  it("uses the preview only when a row has no payload", () => {
    const l = letterFor({ action_type: "send_email", payload: null, preview: { subject: "From preview", bodyHtml: "<p>Clipped</p>", audience: "tenants" } })!;
    expect(l.subject).toBe("From preview");
    expect(l.to).toBe("Tenants");
  });

  it("is safe with an empty payload", () => {
    const l = letterFor({ action_type: "send_email", payload: {} })!;
    expect(l.paragraphs).toEqual([]);
    expect(l.text).toBe("");
  });
});

describe("sanitizing", () => {
  it("drops scripts and their contents, event handlers and styles before the words are read", () => {
    const l = letterFor({
      action_type: "send_email",
      payload: { subject: "s", body_html: '<p onclick="steal()">Hi</p><script>alert(1)</script><iframe src="//x"></iframe><style>p{}</style><p>Bye</p>' },
    })!;
    expect(l.paragraphs).toEqual(["Hi", "Bye"]);
    expect(l.text).not.toMatch(/alert|steal|iframe|style|script/);
  });

  it("shows markup typed as words as words, not as a tag", () => {
    const l = letterFor({ action_type: "post_announcement", payload: { title: "t", content: "Use <b>bold</b> & 5 < 6 \"fine\"" } })!;
    expect(l.paragraphs).toEqual(['Use bold & 5 < 6 "fine"']);
  });

  it("keeps a link's address in plain text, and drops a javascript: one", () => {
    expect(bodyParagraphs('<p>See <a href="https://example.com/a?x=1&amp;y=2">the page</a>.</p>')).toEqual(["See the page (https://example.com/a?x=1&y=2)."]);
    expect(bodyParagraphs('<p><a href="javascript:alert(1)">click</a></p>')).toEqual(["click"]);
  });

  it("turns lists and breaks into plain lines", () => {
    expect(bodyParagraphs("<p>Bring:</p><ul><li>chairs</li><li>water</li></ul>")).toEqual(["Bring:", "• chairs", "• water"]);
  });
});

describe("Copy text", () => {
  it("is plain text with no tags or entities, subject line first", () => {
    const l = letterFor({ action_type: "send_email", payload: { subject: "Q&A", body_html: "<p>Fish &amp; chips</p><p>&lt;3</p>" } })!;
    expect(l.text).toBe("Subject: Q&A\n\nFish & chips\n\n<3");
    expect(l.text).not.toMatch(/&amp;|&lt;|<p>/);
  });
});
