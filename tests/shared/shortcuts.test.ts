import { describe, expect, it } from 'vitest';
import { findShortcut, groupShortcuts, keyCaps, liveRows, matchesKeys, type ShortcutDef } from "#core/shared/shortcuts";

const ev = (key: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey', boolean>> = {}) => ({
	key,
	metaKey: false,
	ctrlKey: false,
	shiftKey: false,
	altKey: false,
	...mods,
});

const rows: ShortcutDef[] = [
	{ id: 'search', key: 'k', mod: true, label: 'Search', group: 'App' },
	{ id: 'new', key: 'n', mod: true, label: 'New…', group: 'File' },
	{ id: 'list', key: '/', mod: true, label: 'Keyboard Shortcuts', group: 'Help' },
	{ id: 'bare', key: 'j', label: 'Next', group: 'Go' },
];

describe('matchesKeys', () => {
	it('takes ⌘ or Ctrl as the mod key', () => {
		expect(matchesKeys(ev('k', { metaKey: true }), rows[0]!)).toBe(true);
		expect(matchesKeys(ev('k', { ctrlKey: true }), rows[0]!)).toBe(true);
		expect(matchesKeys(ev('K', { metaKey: true }), rows[0]!)).toBe(true);
	});

	it('fails on a missing or extra modifier', () => {
		expect(matchesKeys(ev('k'), rows[0]!)).toBe(false);
		expect(matchesKeys(ev('k', { metaKey: true, altKey: true }), rows[0]!)).toBe(false);
		expect(matchesKeys(ev('k', { metaKey: true, shiftKey: true }), rows[0]!)).toBe(false);
		expect(matchesKeys(ev('j', { metaKey: true }), rows[3]!)).toBe(false);
	});

	it('takes a symbol that needs Shift on this layout', () => {
		expect(matchesKeys(ev('/', { metaKey: true, shiftKey: true }), rows[2]!)).toBe(true);
	});
});

describe('findShortcut', () => {
	it('lets ⌘ chords through text fields but not bare keys', () => {
		expect(findShortcut(ev('k', { metaKey: true }), rows, true)?.id).toBe('search');
		expect(findShortcut(ev('j'), rows, true)).toBeUndefined();
		expect(findShortcut(ev('j'), rows, false)?.id).toBe('bare');
	});

	it('honours an explicit inFields', () => {
		const r: ShortcutDef[] = [{ id: 'x', key: 'k', mod: true, label: 'X', group: 'App', inFields: false }];
		expect(findShortcut(ev('k', { metaKey: true }), r, true)).toBeUndefined();
	});
});

describe('keyCaps', () => {
	it('reads ⌘ on a Mac and Ctrl elsewhere', () => {
		expect(keyCaps(rows[0]!, true)).toEqual(['⌘', 'K']);
		expect(keyCaps(rows[0]!, false)).toEqual(['Ctrl', 'K']);
		expect(keyCaps({ key: ',', mod: true, shift: true }, true)).toEqual(['⌘', '⇧', ',']);
	});
});

describe('groupShortcuts', () => {
	it('orders groups as the menu bar does and drops empty ones', () => {
		expect(groupShortcuts(rows).map((g) => g.group)).toEqual(['App', 'File', 'Go', 'Help']);
	});
});

describe('liveRows', () => {
	it('keeps the newest row per key combination and drops rows whose when() is false', () => {
		const shell = { id: 'search', key: 'k', mod: true, label: 'Search', group: 'Go' as const };
		const page = { id: 'page-k', key: 'k', mod: true, label: 'Find in Page', group: 'Edit' as const };
		const off = { id: 'new', key: 'n', mod: true, label: 'New…', group: 'File' as const, when: () => false };
		expect(liveRows([shell, off, page]).map((r) => r.id)).toEqual(['page-k']);
		expect(liveRows([shell, off]).map((r) => r.id)).toEqual(['search']);
	});
});

// A list's keys at the desk (docs/plan-ux-rollout.md W5.5).
import { LIST_KEYS, REQUEST_KEYS, stepRow } from "#core/shared/shortcuts";

describe("list keys", () => {
	const list = Object.values(LIST_KEYS) as ShortcutDef[];

	it("are bare keys that never fire while typing in a field", () => {
		for (const [key, e] of [["j", ev("j")], ["k", ev("k")], ["x", ev("x")], ["/", ev("/")], ["Enter", ev("Enter")], ["Escape", ev("Escape")]] as const) {
			expect(findShortcut(e, list, false)?.key, key).toBe(key.toLowerCase());
			expect(findShortcut(e, list, true), `${key} in a field`).toBeUndefined();
		}
	});

	it("leave ⌘ chords alone: ⌘/ is still the shortcuts list, ⌘K still search", () => {
		const all = [...rows, ...list];
		expect(findShortcut(ev("/", { metaKey: true }), all, false)?.id).toBe("list");
		expect(findShortcut(ev("/"), all, false)?.id).toBe("list-search");
		expect(findShortcut(ev("k", { metaKey: true }), all, false)?.id).toBe("search");
		expect(findShortcut(ev("J", { shiftKey: true }), all, false)).toBeUndefined();
	});

	it("are listed in the ⌘/ sheet under Go and Edit", () => {
		const groups = groupShortcuts(liveRows(list));
		expect(groups.map((g) => g.group)).toEqual(["Edit", "Go"]);
		expect(groups.find((g) => g.group === "Go")!.rows.map((r) => keyCaps(r, true).join(""))).toEqual(["J", "K", "↩︎", "Esc"]);
		expect(groups.find((g) => g.group === "Edit")!.rows.map((r) => r.label)).toEqual(["Select Row", "Search the List"]);
	});

	it.each([
		[-1, 5, 1, 0],
		[-1, 5, -1, 4],
		[0, 5, 1, 1],
		[4, 5, 1, 4],
		[0, 5, -1, 0],
		[2, 5, -1, 1],
		[9, 5, 1, 0],
		[0, 0, 1, -1],
	] as const)("stepRow(%i of %i, %i) → %i", (current, count, dir, want) => {
		expect(stepRow(current, count, dir)).toBe(want);
	});
});

describe("request keys (W7.5)", () => {
	const list = Object.values(REQUEST_KEYS) as ShortcutDef[];

	it("r, a and c are bare keys that never fire while typing", () => {
		for (const [key, id] of [["r", "request-reply"], ["a", "request-assign"], ["c", "request-close"]] as const) {
			expect(findShortcut(ev(key), list, false)?.id).toBe(id);
			expect(findShortcut(ev(key), list, true), `${key} in a field`).toBeUndefined();
			expect(findShortcut(ev(key, { metaKey: true }), list, false), `⌘${key}`).toBeUndefined();
			expect(findShortcut(ev(key.toUpperCase(), { shiftKey: true }), list, false), `⇧${key}`).toBeUndefined();
		}
	});

	it("share no key with the list's keys or the app's chords", () => {
		const caps = (rs: readonly ShortcutDef[]) => rs.map((r) => keyCaps(r, true).join("+"));
		const req = caps(list);
		for (const c of [...caps(Object.values(LIST_KEYS) as ShortcutDef[]), ...caps(rows)]) expect(req).not.toContain(c);
	});

	it("are listed in the ⌘/ sheet under Edit, while live", () => {
		let live = true;
		const reg = list.map((r) => ({ ...r, when: () => live }));
		expect(groupShortcuts(liveRows(reg)).map((g) => [g.group, g.rows.map((r) => `${keyCaps(r, true).join("")} ${r.label}`)])).toEqual([
			["Edit", ["R Reply", "A Assign…", "C Close Request"]],
		]);
		live = false;
		expect(liveRows(reg)).toEqual([]);
	});
});
