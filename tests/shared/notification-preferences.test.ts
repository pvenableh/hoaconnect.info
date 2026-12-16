import { describe, it, expect } from "vitest";
import {
  emailAllowed,
  emailMasterOn,
  bellAllowed,
  allMuted,
  digestEnabled,
  digestCadence,
  digestHour,
  digestSections,
  shouldSendDigest,
  sanitizePreferences,
  DIGEST_DEFAULTS,
  PAYMENT_NOTICES,
  paymentNoticeAllowed,
  NOTIFICATION_CATEGORIES,
} from "#core/shared/notifications/preferences";

describe("notification preferences — immediate gating (opt-in defaults)", () => {
  it("emails by default when nothing is set", () => {
    expect(emailAllowed(null, "announcement")).toBe(true);
    expect(emailAllowed({}, "meeting")).toBe(true);
    expect(emailMasterOn(null)).toBe(true);
  });

  it("honors the app's master email switch (`_email`)", () => {
    expect(emailAllowed({ _email: false }, "announcement")).toBe(false);
    expect(emailMasterOn({ _email: false })).toBe(false);
    expect(emailAllowed({ _email: true }, "announcement")).toBe(true);
  });

  it("honors _all mute for both channels", () => {
    expect(allMuted({ _all: false })).toBe(true);
    expect(emailAllowed({ _all: false }, "announcement")).toBe(false);
    expect(bellAllowed({ _all: false }, "announcement")).toBe(false);
  });

  it("honors per-category opt-out (default on)", () => {
    expect(emailAllowed({ announcement: false }, "announcement")).toBe(false);
    expect(emailAllowed({ announcement: false }, "meeting")).toBe(true);
    expect(bellAllowed({ meeting_bell: false }, "meeting")).toBe(false);
    expect(bellAllowed({ meeting_bell: false }, "announcement")).toBe(true);
  });

  it("the phone line is a category, on by default with no backfill, and each channel can be muted on its own", () => {
    expect(NOTIFICATION_CATEGORIES).toContainEqual({ key: "phone", label: "Phone line" });
    expect(emailAllowed(null, "phone")).toBe(true);
    expect(bellAllowed({}, "phone")).toBe(true);
    expect(bellAllowed({ phone_bell: false }, "phone")).toBe(false);
    expect(emailAllowed({ phone_bell: false }, "phone")).toBe(true);
    expect(emailAllowed({ phone: false }, "phone")).toBe(false);
    expect(emailAllowed({ phone: false }, "meeting")).toBe(true);
    expect(sanitizePreferences({ phone: false, phone_bell: false })).toMatchObject({ phone: false, phone_bell: false });
  });

  it("keeps `_email` through sanitizing and drops a non-boolean", () => {
    expect(sanitizePreferences({ _email: false })._email).toBe(false);
    expect(sanitizePreferences({ _email: "no" })._email).toBeUndefined();
  });
});

describe("notification preferences — digest", () => {
  it("is off unless explicitly enabled", () => {
    expect(digestEnabled(null)).toBe(false);
    expect(digestEnabled({ digest_enabled: true })).toBe(true);
  });

  it("falls back to defaults for cadence/hour/sections", () => {
    expect(digestCadence(null)).toBe(DIGEST_DEFAULTS.cadence);
    expect(digestHour(null)).toBe(DIGEST_DEFAULTS.hour);
    expect(digestSections(null)).toEqual(DIGEST_DEFAULTS.sections);
    expect(digestHour({ digest_hour: 99 })).toBe(DIGEST_DEFAULTS.hour); // out of range
  });

  describe("shouldSendDigest", () => {
    const base = { digest_enabled: true, digest_hour: 8 };

    it("never fires when disabled or cadence off", () => {
      expect(shouldSendDigest({ ...base, digest_enabled: false }, 8, 1)).toBe(false);
      expect(shouldSendDigest({ ...base, digest_cadence: "off" }, 8, 1)).toBe(false);
    });

    it("only fires at the configured local hour", () => {
      expect(shouldSendDigest({ ...base, digest_cadence: "daily" }, 8, 3)).toBe(true);
      expect(shouldSendDigest({ ...base, digest_cadence: "daily" }, 9, 3)).toBe(false);
    });

    it("weekly fires Mondays only", () => {
      expect(shouldSendDigest({ ...base, digest_cadence: "weekly" }, 8, 1)).toBe(true);
      expect(shouldSendDigest({ ...base, digest_cadence: "weekly" }, 8, 2)).toBe(false);
    });

    it("weekdays skips the weekend", () => {
      expect(shouldSendDigest({ ...base, digest_cadence: "weekdays" }, 8, 5)).toBe(true);
      expect(shouldSendDigest({ ...base, digest_cadence: "weekdays" }, 8, 6)).toBe(false);
      expect(shouldSendDigest({ ...base, digest_cadence: "weekdays" }, 8, 0)).toBe(false);
    });
  });
});

describe("sanitizePreferences", () => {
  it("keeps only known keys with correct types", () => {
    const out = sanitizePreferences({
      _all: true,
      announcement: false,
      meeting_bell: false,
      digest_enabled: true,
      digest_cadence: "daily",
      digest_hour: 7,
      digest_sections: ["meetings", "bogus"],
      evil: "<script>",
      payment: "not-a-bool",
    });
    expect(out).toEqual({
      _all: true,
      announcement: false,
      meeting_bell: false,
      digest_enabled: true,
      digest_cadence: "daily",
      digest_hour: 7,
      digest_sections: ["meetings"],
    });
  });

  it("drops an out-of-range hour and invalid cadence", () => {
    const out = sanitizePreferences({ digest_hour: 42, digest_cadence: "hourly" });
    expect(out.digest_hour).toBeUndefined();
    expect(out.digest_cadence).toBeUndefined();
  });

  it("returns an empty object for junk input", () => {
    expect(sanitizePreferences(null)).toEqual({});
    expect(sanitizePreferences("nope")).toEqual({});
  });
});

describe("payment notices (spec-payments-owner §6, D-12)", () => {
  const off = Object.fromEntries(PAYMENT_NOTICES.map((n) => [n.key, false]));

  it("has four switchable notices", () => {
    expect(PAYMENT_NOTICES.filter((n) => n.optional).map((n) => n.key)).toEqual(["payment_posted", "payment_received", "payment_on_its_way", "credit_issued", "payment_refunded", "statement_year_end"]);
  });

  it("an optional switch stops email and push, never the bell; a missing key is on", () => {
    expect(paymentNoticeAllowed({ payment_posted: false }, "payment_posted", "email")).toBe(false);
    expect(paymentNoticeAllowed({ payment_posted: false }, "payment_posted", "push")).toBe(false);
    expect(paymentNoticeAllowed({ payment_posted: false }, "payment_posted", "bell")).toBe(true);
    expect(paymentNoticeAllowed(null, "payment_posted", "email")).toBe(true);
  });

  it("the always-sent kinds ignore every switch", () => {
    for (const n of PAYMENT_NOTICES.filter((x) => !x.optional)) {
      for (const channel of ["email", "push", "bell"] as const) expect(paymentNoticeAllowed(off, n.key, channel)).toBe(true);
    }
  });

  it("a save keeps the optional switches and drops the others", () => {
    expect(sanitizePreferences({ payment_posted: false, payment_failed: false, statement_year_end: true })).toEqual({ payment_posted: false, statement_year_end: true });
  });
});
