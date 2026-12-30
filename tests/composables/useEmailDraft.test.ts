/**
 * The composer's autosave (core/app/composables/useEmailDraft.ts): what counts
 * as an edit, one save at a time, what a failed save does, and what happens to
 * the last edits when the page goes away.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, reactive, ref } from "vue";
import { AUTOSAVE_DELAY_MS, useEmailDraft } from "#core/app/composables/useEmailDraft";

type Save = (p: { subject: string }, o: { keepalive: boolean }) => Promise<boolean>;

function setup(over: { emailId?: string; subject?: string } = {}) {
  const form = reactive({ subject: over.subject ?? "" });
  const emailId = ref<string | undefined>(over.emailId);
  const enabled = ref(true);
  const save = vi.fn<Save>(async () => {
    emailId.value ??= "e1";
    return true;
  });
  const askToLeave = vi.fn(async () => false);
  let draft!: ReturnType<typeof useEmailDraft<{ subject: string }>>;
  const w = mount(
    defineComponent({
      setup() {
        draft = useEmailDraft({
          emailId,
          payload: () => ({ subject: form.subject }),
          save,
          enabled: () => enabled.value,
          hasContent: () => !!form.subject,
          askToLeave,
        });
        return () => null;
      },
    })
  );
  const type = async (s: string) => {
    draft.touch();
    form.subject = s;
    await flushPromises();
  };
  return { form, emailId, enabled, save, askToLeave, draft, w, type };
}

/** A save that lands when told to. */
function slow(save: ReturnType<typeof setup>["save"]) {
  let land!: (v: boolean) => void;
  let fail!: (e: unknown) => void;
  save.mockImplementationOnce(() => new Promise((res, rej) => ((land = res), (fail = rej))));
  return { land: (v = true) => land(v), fail: (e: unknown = new Error("down")) => fail(e) };
}
const tick = async (ms = AUTOSAVE_DELAY_MS) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flushPromises();
};
const unload = () => {
  const e = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
};
const saved = (save: ReturnType<typeof setup>["save"]) => save.mock.calls.map(([p]) => p.subject);

let mounted: Array<ReturnType<typeof setup>> = [];
const make = (over?: Parameters<typeof setup>[0]) => {
  const s = setup(over);
  mounted.push(s);
  return s;
};

beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
afterEach(() => {
  for (const s of mounted) {
    s.enabled.value = false;
    s.w.unmount();
  }
  mounted = [];
  vi.useRealTimers();
});

describe("what saves", () => {
  it("saves once, 1.5 s after the last change", async () => {
    const { type, save, draft } = make();
    await type("P");
    expect(draft.state.value).toBe("edited");
    await tick(1000);
    await type("Pool");
    await tick(1499);
    expect(save).not.toHaveBeenCalled();
    await tick(1);
    expect(saved(save)).toEqual(["Pool"]);
    expect(draft.state.value).toBe("saved");
    await tick(10_000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("does not take the form filling itself in for an edit", async () => {
    const { form, save, draft, type } = make({ emailId: "e1" });
    form.subject = "Loaded";
    await flushPromises();
    await tick();
    expect(draft.dirty.value).toBe(false);
    await type("Loaded, then changed");
    await tick();
    expect(saved(save)).toEqual(["Loaded, then changed"]);
  });

  it("never stores an empty new email, but does store an emptied draft", async () => {
    const fresh = make();
    await fresh.type("P");
    await fresh.type("");
    await tick();
    expect(fresh.save).not.toHaveBeenCalled();
    const old = make({ emailId: "e1", subject: "Pool" });
    await old.type("");
    await tick();
    expect(saved(old.save)).toEqual([""]);
  });

  it("never saves an email that isn't a draft, by timer, key, leaving or closing", async () => {
    const { type, enabled, save, draft, askToLeave } = make({ emailId: "e1", subject: "Dues" });
    enabled.value = false;
    await type("Dues, changed");
    await tick();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", metaKey: true }));
    expect(unload()).toBe(false);
    expect(await draft.confirmLeave()).toBe(true);
    expect(askToLeave).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("Cmd-S saves at once and keeps the browser's own Save away", async () => {
    const { type, save } = make();
    await type("Pool");
    const e = new KeyboardEvent("keydown", { key: "s", metaKey: true, cancelable: true });
    window.dispatchEvent(e);
    await flushPromises();
    expect(e.defaultPrevented).toBe(true);
    expect(saved(save)).toEqual(["Pool"]);
  });
});

describe("one save at a time", () => {
  it("an edit made during a save is saved after it, never beside it", async () => {
    const { type, save, draft } = make();
    const first = slow(save);
    await type("A");
    await tick();
    expect(draft.state.value).toBe("saving");
    await type("AB");
    await tick(5000);
    void draft.flush();
    await flushPromises();
    expect(save).toHaveBeenCalledTimes(1);
    first.land();
    await tick();
    expect(saved(save)).toEqual(["A", "AB"]);
    expect(draft.state.value).toBe("saved");
  });

  it("hold waits for the save on its way, and no other starts until it is done", async () => {
    const { type, save, draft } = make();
    const first = slow(save);
    await type("A");
    await tick();
    let release!: () => void;
    const work = vi.fn(() => new Promise<void>((r) => (release = r)));
    const held = draft.hold(work);
    await flushPromises();
    expect(work).not.toHaveBeenCalled();
    first.land();
    await flushPromises();
    expect(work).toHaveBeenCalledTimes(1);
    await type("AB");
    await tick(5000);
    expect(save).toHaveBeenCalledTimes(1);
    release();
    await held;
    await tick();
    expect(saved(save)).toEqual(["A", "AB"]);
  });

  it("drops the held work when the save it waited for loaded someone else's version", async () => {
    const { type, save, draft } = make({ emailId: "e1" });
    const first = slow(save);
    await type("Mine");
    await tick();
    const send = vi.fn(async () => "sent");
    const held = draft.hold(send);
    first.land(false);
    expect(await held).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(draft.dirty.value).toBe(false);
  });

  it("saves nothing more once the email has been sent or scheduled", async () => {
    const { type, save, draft } = make({ emailId: "e1" });
    await type("Pool");
    await draft.hold(async () => draft.finish());
    await type("Pool!");
    await tick();
    expect(await draft.confirmLeave()).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });
});

describe("a failed save", () => {
  it("says so, keeps the edit, and tries again on the next change", async () => {
    const { type, save, draft } = make();
    save.mockRejectedValueOnce(new Error("down"));
    await type("A");
    await tick();
    expect(draft.state.value).toBe("failed");
    await tick(10_000);
    expect(save).toHaveBeenCalledTimes(1);
    await type("AB");
    await tick();
    expect(saved(save)).toEqual(["A", "AB"]);
    expect(draft.state.value).toBe("saved");
  });

  it("leaving tries once more, then asks; staying keeps the edit", async () => {
    const { type, save, draft, askToLeave } = make();
    save.mockRejectedValue(new Error("down"));
    await type("A");
    await tick();
    expect(await draft.confirmLeave()).toBe(false);
    expect(save).toHaveBeenCalledTimes(2);
    expect(askToLeave).toHaveBeenCalledTimes(1);
    expect(draft.dirty.value).toBe(true);
    askToLeave.mockResolvedValueOnce(true);
    expect(await draft.confirmLeave()).toBe(true);
  });

  it("closing the tab asks", async () => {
    const { type, save } = make();
    save.mockRejectedValue(new Error("down"));
    await type("A");
    await tick();
    expect(unload()).toBe(true);
  });

  it("an email sent elsewhere stops saving, and leaving asks", async () => {
    const { type, save, draft, askToLeave } = make({ emailId: "e1" });
    save.mockImplementationOnce(async () => {
      draft.stop();
      throw new Error("not a draft");
    });
    await type("A");
    await tick();
    await type("AB");
    await tick();
    expect(save).toHaveBeenCalledTimes(1);
    expect(await draft.confirmLeave()).toBe(false);
    expect(askToLeave).toHaveBeenCalledTimes(1);
  });
});

describe("leaving mid-edit", () => {
  it("a route change saves first and doesn't ask", async () => {
    const { type, save, draft, askToLeave } = make();
    await type("Pool");
    expect(await draft.confirmLeave()).toBe(true);
    expect(saved(save)).toEqual(["Pool"]);
    expect(askToLeave).not.toHaveBeenCalled();
  });

  it("a closing tab sends the save with keepalive and doesn't ask", async () => {
    const { type, save } = make();
    await type("Pool");
    expect(unload()).toBe(false);
    expect(save).toHaveBeenCalledWith({ subject: "Pool" }, { keepalive: true });
  });

  it("a closing tab asks when the draft is too large for that", async () => {
    const { type, save } = make();
    await type("x".repeat(70_000));
    expect(unload()).toBe(true);
    expect(save).toHaveBeenCalledWith(expect.anything(), { keepalive: false });
  });

  it("a closing tab asks when newer edits are waiting on a save, and not when none are", async () => {
    const { type, save } = make();
    const first = slow(save);
    await type("A");
    await tick();
    expect(unload()).toBe(false);
    await type("AB");
    expect(unload()).toBe(true);
    first.land();
    await tick();
  });

  it("going away without a route change still saves, after the save on its way", async () => {
    const { type, save, w } = make();
    const first = slow(save);
    await type("A");
    await tick();
    await type("AB");
    w.unmount();
    first.land();
    await flushPromises();
    expect(saved(save)).toEqual(["A", "AB"]);
  });
});
