/**
 * Two small helpers from plan session 21.
 *
 * WHY THIS TEST EXISTS: Escape typed in the request panel's composer never
 * closed the panel. ProseMirror prevents every Escape (prosemirror-view's
 * captureKeyDown), and the slide-over stack read `defaultPrevented` as "a
 * layer above used it". The first test pins that ProseMirror behaviour, so a
 * library change that drops it shows up here.
 *
 * A failed upload row showed ofetch's `[POST] "/api/…": 500` line instead of
 * the route's reason. `failureReason` reads the body first.
 */
import { describe, it, expect, afterEach } from "vitest";
import { Editor } from "@tiptap/vue-3";
import StarterKit from "@tiptap/starter-kit";
import { escapeClaimed, leaveEditor, passEscape } from "#core/shared/escape-passthrough";
import { failureReason, isRefusal } from "#core/shared/failure-reason";

const escape = () => new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true, cancelable: true });

describe("Escape in a ProseMirror editor", () => {
  let editor: Editor | null = null;
  afterEach(() => {
    editor?.destroy();
    editor = null;
  });

  it("is prevented whether or not anything used it", () => {
    editor = new Editor({ element: document.createElement("div"), extensions: [StarterKit] });
    const event = escape();
    editor.view.dom.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(escapeClaimed(event)).toBe(true);
  });

  it("reaches the stack when the editor passes it", () => {
    editor = new Editor({
      element: document.createElement("div"),
      extensions: [StarterKit],
      editorProps: {
        handleKeyDown: (_view, event) => {
          if (event.key === "Escape") passEscape(event);
          return false;
        },
      },
    });
    const event = escape();
    editor.view.dom.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(escapeClaimed(event)).toBe(false);
  });

  it("an Escape nobody prevented is not claimed", () => {
    expect(escapeClaimed(escape())).toBe(false);
  });
});

// Session 22: leaving a composer with text dropped focus to <body>, so a
// keyboard user lost their place and a docked inspector's next Escape was
// aimed at nothing. It now lands on the surface around the editor.
describe("leaveEditor", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("moves focus to the nearest data-escape-home surface", () => {
    document.body.innerHTML = `<div id="panel" tabindex="-1" data-escape-home><div><div id="ed" contenteditable="true"></div></div></div>`;
    const ed = document.getElementById("ed")!;
    ed.focus();
    leaveEditor(ed);
    expect(document.activeElement?.id).toBe("panel");
  });

  it("blurs when no surface is marked", () => {
    document.body.innerHTML = `<div id="ed" contenteditable="true"></div>`;
    const ed = document.getElementById("ed")!;
    ed.focus();
    leaveEditor(ed);
    expect(document.activeElement).toBe(document.body);
  });
});

describe("failureReason", () => {
  it("prefers the route's message in an ofetch error body", () => {
    const err = Object.assign(new Error('[POST] "/api/directus/files/upload": 413 Payload Too Large'), {
      data: { statusCode: 413, message: "File is larger than 50 MB" },
    });
    expect(failureReason(err, "Upload failed")).toBe("File is larger than 50 MB");
  });

  it("drops ofetch's transport line when the body says nothing", () => {
    const err = new Error('[POST] "/api/directus/files/upload": <no response> Failed to fetch');
    expect(failureReason(err, "Upload failed")).toBe("Upload failed");
  });

  it("reads a Directus SDK error", () => {
    const err = { errors: [{ message: "You don't have permission to access this.", extensions: { code: "FORBIDDEN" } }], response: { status: 403 } };
    expect(failureReason(err, "Failed to upload file")).toBe("You don't have permission to access this.");
  });

  it("reads Directus errors relayed in a body", () => {
    expect(failureReason({ data: { errors: [{ message: "Invalid payload" }] } }, "x")).toBe("Invalid payload");
  });

  it("keeps a plain Error's own words", () => {
    expect(failureReason(new Error("That folder is not in your community's library"), "x")).toBe(
      "That folder is not in your community's library",
    );
  });

  it("falls back on nothing useful", () => {
    expect(failureReason(undefined, "Upload failed")).toBe("Upload failed");
    expect(failureReason({ message: "  " }, "Upload failed")).toBe("Upload failed");
  });

  // Bodies as Nitro's production handler sends them, read off a live h3 app.
  const refused = (statusCode: number, body: Record<string, unknown> | undefined) =>
    Object.assign(new Error(`[POST] "/api/directus/items": ${statusCode} Server Error`), {
      name: "FetchError",
      statusCode,
      statusMessage: "Server Error",
      data: body && { error: true, url: "/api/directus/items", statusCode, statusMessage: "Server Error", ...body },
    });

  it("reads message before the stock statusMessage", () => {
    expect(failureReason(refused(422, { message: "That name is taken." }), "x")).toBe("That name is taken.");
  });

  it("never shows a stock Server Error", () => {
    expect(failureReason(refused(404, { message: "" }), "Couldn't save.")).toBe("Couldn't save.");
    expect(failureReason(refused(502, undefined), "Couldn't save.")).toBe("Couldn't save.");
  });

  it("reads a body that has only a statusMessage", () => {
    expect(failureReason({ data: { statusMessage: "Voting has closed." } }, "x")).toBe("Voting has closed.");
  });

  it("hides what a catch-all 500 passed on", () => {
    expect(failureReason(refused(500, { message: "relation hoa_units does not exist" }), "Couldn't save.")).toBe("Couldn't save.");
    expect(failureReason({ errors: [{ message: "An unexpected error occurred." }], response: { status: 500 } }, "x")).toBe("x");
  });

  it("shows a 500 the route wrote for people, marked by its data", () => {
    const said = "The transition stopped at \"Remove access\". Everything before it was applied; nothing after it was.";
    expect(failureReason(refused(500, { message: said, data: { completed: false } }), "x")).toBe(said);
  });

  it("shows a 502 or 503 sentence", () => {
    expect(failureReason(refused(503, { message: "Sending is not set up on this server yet." }), "x")).toBe("Sending is not set up on this server yet.");
  });

  it.each(["fetch failed", "Cannot read properties of undefined (reading 'id')", "connect ECONNREFUSED 127.0.0.1:8055", "row is not defined"])(
    "hides runtime text a 400 passed on: %s",
    (message) => {
      expect(failureReason(refused(400, { message }), "Couldn't save.")).toBe("Couldn't save.");
    },
  );

  it("hides a request line wherever it sits", () => {
    const line = '[PATCH] "/api/org/pages/1": 422 Server Error';
    expect(failureReason(new Error(`Save failed: ${line}`), "x")).toBe("x");
    expect(failureReason(refused(400, { message: line }), "x")).toBe("x");
    expect(failureReason(line, "x")).toBe("x");
  });

  it("hides the browser's own errors", () => {
    expect(failureReason(new TypeError("Failed to fetch"), "x")).toBe("x");
    expect(failureReason(new DOMException("The operation was aborted.", "AbortError"), "x")).toBe("x");
  });

  it("keeps a Stripe.js error's sentence", () => {
    expect(failureReason({ type: "card_error", message: "Your card was declined." }, "x")).toBe("Your card was declined.");
  });
});

describe("isRefusal", () => {
  it("is true for a 4xx answer and false for a dropped connection or a 5xx", () => {
    expect(isRefusal({ data: { statusCode: 403 } })).toBe(true);
    expect(isRefusal({ statusCode: 409 })).toBe(true);
    expect(isRefusal({ statusCode: 500 })).toBe(false);
    expect(isRefusal({ statusCode: 429 })).toBe(false);
    expect(isRefusal(new Error('[GET] "/api/x": <no response> Failed to fetch'))).toBe(false);
    expect(isRefusal(null)).toBe(false);
  });
});
