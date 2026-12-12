import { describe, it, expect } from "vitest";
import { fromDirectusLanguage, personTimeZone, toDirectusLanguage } from "#core/shared/user-locale";

describe("user-locale", () => {
  it("maps the app's codes to Directus's and back, a regional variant included", () => {
    expect(["en", "es", "fr", "de", "ja", null].map(toDirectusLanguage)).toEqual(["en-US", "es-ES", "fr-FR", "de-DE", null, null]);
    expect(["en-US", "es-MX", "fr_CA", "DE", "ja-JP", "", null].map(fromDirectusLanguage)).toEqual(["en", "es", "fr", "de", null, null, null]);
  });

  it("the person's own zone wins when it is real; else the fallback (the community's)", () => {
    expect(personTimeZone("Europe/Paris", "America/Chicago")).toBe("Europe/Paris");
    expect(personTimeZone(undefined, "America/Chicago")).toBe("America/Chicago");
    expect(personTimeZone("Mars/Olympus", "America/Chicago")).toBe("America/Chicago");
  });
});
