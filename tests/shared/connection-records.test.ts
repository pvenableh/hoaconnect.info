/**
 * Connections records (docs/spec-connections.md, "The records"; Decided 1, 4).
 */
import { describe, expect, it } from "vitest";
import {
  CONNECTION_CATEGORIES,
  CONNECTION_PROVIDERS,
  CONNECTION_PUBLIC_FIELDS,
  CONNECTION_STATUSES,
  CONNECTION_VIEW_KINDS,
  MAX_CONNECTION_LABEL_LENGTH,
  MAX_LAST_ERROR_LENGTH,
  MAX_VIEW_SUBJECT_LENGTH,
  PAUSED_SECRET_RETENTION_DAYS,
  PROVIDER_CATEGORIES,
  VIEW_KIND_CATEGORY,
  VIEW_KIND_LABELS,
  VIEW_RETENTION_DAYS,
  checkConnectionLabel,
  connectionCategoryOf,
  connectionProviderOf,
  connectionStatusOf,
  connectionViewKindOf,
  lastErrorOf,
  pausedSecretCutoff,
  providerServes,
  secretHintOf,
  viewRetentionCutoff,
  viewSubjectOf,
} from "#core/shared/connections/records";
import { CollectionNames, type HoaConnection, type HoaConnectionView } from "#core/types/directus";

describe("providers and categories", () => {
  it("has Swiftlane for doors, Verkada for cameras (Decided 1) and the demo for both", () => {
    expect(PROVIDER_CATEGORIES.swiftlane).toEqual(["access_control"]);
    expect(PROVIDER_CATEGORIES.verkada).toEqual(["cameras"]);
    expect([...PROVIDER_CATEGORIES.demo].sort()).toEqual([...CONNECTION_CATEGORIES].sort());
  });

  it("gives every provider at least one category", () => {
    for (const p of CONNECTION_PROVIDERS) expect(PROVIDER_CATEGORIES[p].length).toBeGreaterThan(0);
  });

  it("knows which provider serves which category", () => {
    expect(providerServes("swiftlane", "access_control")).toBe(true);
    expect(providerServes("swiftlane", "cameras")).toBe(false);
    expect(providerServes("verkada", "cameras")).toBe(true);
    expect(providerServes("demo", "cameras")).toBe(true);
    expect(providerServes("hikvision", "cameras")).toBe(false);
    expect(providerServes("verkada", "intercom")).toBe(false);
  });

  it("files every view kind under a category, with a label", () => {
    for (const k of CONNECTION_VIEW_KINDS) {
      expect(CONNECTION_CATEGORIES).toContain(VIEW_KIND_CATEGORY[k]);
      expect(VIEW_KIND_LABELS[k]).toBeTruthy();
    }
    expect(VIEW_KIND_CATEGORY.event_photo).toBe("access_control");
    expect(VIEW_KIND_CATEGORY.camera_snapshot).toBe("cameras");
  });
});

describe("readers", () => {
  it("accept only known values", () => {
    expect(connectionCategoryOf("cameras")).toBe("cameras");
    expect(connectionCategoryOf("Cameras")).toBeNull();
    expect(connectionProviderOf("demo")).toBe("demo");
    expect(connectionProviderOf(null)).toBeNull();
    expect(connectionStatusOf("failing")).toBe("failing");
    expect(connectionStatusOf("deleted")).toBeNull();
    expect(connectionViewKindOf("camera_live")).toBe("camera_live");
    expect(connectionViewKindOf(1)).toBeNull();
  });
});

describe("field rules", () => {
  it("hints with the last four characters of a long token only", () => {
    expect(secretHintOf("  sl_live_abcdef123456  ")).toBe("3456");
    expect(secretHintOf("short123")).toBeNull();
    expect(secretHintOf("")).toBeNull();
  });

  it("checks a label", () => {
    expect(checkConnectionLabel("  Front entrance ")).toEqual({ ok: true, value: "Front entrance" });
    expect(checkConnectionLabel("   ")).toEqual({ ok: false, reason: "label_required" });
    expect(checkConnectionLabel(7)).toEqual({ ok: false, reason: "label_required" });
    expect(checkConnectionLabel("x".repeat(MAX_CONNECTION_LABEL_LENGTH + 1))).toEqual({ ok: false, reason: "label_too_long" });
  });

  it("cuts a subject and an error to their columns", () => {
    expect(viewSubjectOf("e".repeat(500))).toHaveLength(MAX_VIEW_SUBJECT_LENGTH);
    expect(viewSubjectOf(42)).toBe("42");
    expect(viewSubjectOf("  ")).toBeNull();
    expect(viewSubjectOf({})).toBeNull();
    expect(lastErrorOf("x".repeat(400))).toHaveLength(MAX_LAST_ERROR_LENGTH);
  });
});

describe("retention", () => {
  const now = new Date("2026-12-04T12:00:00.000Z");

  it("keeps the view log two years (Decided 4)", () => {
    expect(VIEW_RETENTION_DAYS).toBe(730);
    expect(viewRetentionCutoff(now).toISOString()).toBe("2024-12-04T12:00:00.000Z");
  });

  it("keeps a paused connection's credentials 90 days", () => {
    expect(PAUSED_SECRET_RETENTION_DAYS).toBe(90);
    expect(pausedSecretCutoff(now).toISOString()).toBe("2026-09-05T12:00:00.000Z");
  });
});

describe("the schema matches the rules", () => {
  it("lists both collections", () => {
    expect(CollectionNames.hoa_connections).toBe("hoa_connections");
    expect(CollectionNames.hoa_connection_views).toBe("hoa_connection_views");
  });

  it("types the choice fields with exactly the rule values", () => {
    // Compile-time: assigning every rule value to the typed field fails tsc if one is missing.
    const c: Pick<HoaConnection, "category" | "provider" | "status">[] = CONNECTION_CATEGORIES.flatMap((category) =>
      CONNECTION_PROVIDERS.flatMap((provider) => CONNECTION_STATUSES.map((status) => ({ category, provider, status })))
    );
    const v: Pick<HoaConnectionView, "kind">[] = CONNECTION_VIEW_KINDS.map((kind) => ({ kind }));
    expect(c.length).toBe(CONNECTION_CATEGORIES.length * CONNECTION_PROVIDERS.length * CONNECTION_STATUSES.length);
    expect(v.length).toBe(CONNECTION_VIEW_KINDS.length);
  });

  it("never lets a browser-facing read name the sealed columns", () => {
    for (const f of ["secret", "key_version"]) expect(CONNECTION_PUBLIC_FIELDS as readonly string[]).not.toContain(f);
  });
});
