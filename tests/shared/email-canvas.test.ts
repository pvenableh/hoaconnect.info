/** The builder's stored canvas: it reopens as the same blocks and assembles the same email. */
import { describe, expect, it } from "vitest";
import { ref } from "vue";
import { useEmailBuilder } from "#core/app/composables/useEmailBuilder";
import { readCanvas } from "#core/shared/email/canvas";
import { openedSubject, storedSubject, UNTITLED_SUBJECT } from "#core/shared/email/draft";

const hero = {
  id: "b1",
  name: "Hero",
  slug: "hero",
  category: "hero",
  mjml_source: '<mj-section background-color="{{{bg_color}}}"><mj-text>{{{title}}} {{first_name}}</mj-text></mj-section>',
  variables_schema: [{ key: "title", label: "Title", type: "text", default: "Hi" }],
} as any;

describe("builder canvas", () => {
  it("survives being stored: same blocks, same order, same MJML", () => {
    const a = useEmailBuilder(ref("org"));
    a.addBlock(hero);
    a.addBlock({ ...hero, id: "b2", name: "Second" });
    a.updateVariables(a.canvas.value[0]!.instanceId, { title: "Pool" });
    a.moveBlock(a.canvas.value[1]!.instanceId, "up");
    const back = readCanvas(JSON.parse(JSON.stringify(a.stored.value)))!;
    const b = useEmailBuilder(ref("org"));
    b.load(back);
    expect(b.canvas.value.map((x) => x.block.name)).toEqual(["Second", "Hero"]);
    expect(b.mjml.value).toBe(a.mjml.value);
    expect(b.mjml.value).toContain("Pool {{first_name}}");
    expect(b.stored.value).toEqual(a.stored.value);
  });

  it("is null when empty, and refuses anything it did not write", () => {
    expect(useEmailBuilder(ref("org")).stored.value).toBeNull();
    for (const bad of [
      null,
      undefined,
      "",
      "{",
      {},
      [],
      { version: 2, blocks: [] },
      { version: 1, blocks: [] },
      { version: 1, blocks: [{ block: hero }, { block: { id: "x" } }] },
    ]) {
      expect(readCanvas(bad)).toBeNull();
    }
  });

  it("reads JSON text, and drops variables that aren't plain values", () => {
    const c = readCanvas(JSON.stringify({ version: 1, blocks: [{ block: hero, variables: { title: "A", bad: { x: 1 } } }] }))!;
    expect(c.blocks[0]!.variables).toEqual({ title: "A" });
  });
});

it("a draft with no subject is stored under a stand-in and opens empty", () => {
  expect(storedSubject("  ")).toBe(UNTITLED_SUBJECT);
  expect(storedSubject("Pool")).toBe("Pool");
  expect(openedSubject(UNTITLED_SUBJECT)).toBe("");
  expect(openedSubject("Pool")).toBe("Pool");
});
