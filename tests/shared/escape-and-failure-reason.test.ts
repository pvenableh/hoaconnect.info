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
import { failureReason } from "#core/shared/failure-reason";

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
});
