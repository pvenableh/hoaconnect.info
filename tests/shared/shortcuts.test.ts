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
