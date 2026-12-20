/** The one brand loader of generated documents (docs/plan-branded-documents.md §3.2, BD.1). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { documentBrand, resetDocumentBrandCache } from "#core/server/utils/document-brand";

vi.mock("@directus/sdk", async (orig) => ({
  ...(await orig<any>()),
  readAssetArrayBuffer: (id: string, query: unknown) => ({ id, query }),
}));

/** A 40×20 PNG. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAYAAAD/Rn+7AAAAM0lEQVR4nO3OMQ0AAAjAMISgCy24BxVkHDv6N7J6Pgs6YNAgHTBokA4YNEgHDBqkAwavLVuc+Gwlv1HTAAAAAElFTkSuQmCC", "base64");

const files = new Map<string, Buffer>();
const request = vi.fn(async (op: { id: string; query: unknown }) => {
  const bytes = files.get(op.id);
  if (!bytes) throw new Error("no such file");
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
});
vi.stubGlobal("getTypedDirectus", () => ({ request }));

const org = (settings: Record<string, unknown> = {}) => ({
  id: "org-1", name: "Lenox Plaza Association", legal_name: "Lenox Plaza Association, Inc.",
  street_address: "123 Main St", city: "Brooklyn", state: "NY", zip: "11201", email: "board@lenox.example", phone: "555-0100",
  settings: { colors: [{ primary: "#336699" }], ...settings },
});

beforeEach(() => {
  resetDocumentBrandCache();
  files.clear();
  files.set("logo", PNG).set("icon", PNG).set("svg", Buffer.from("<svg/>"));
  request.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("documentBrand", () => {
  it("reads the logo, not the icon, with the name, address, contact and colour", async () => {
    const brand = await documentBrand(org({ logo: "logo", icon: "icon" }));
    expect(brand).toMatchObject({
      name: "Lenox Plaza Association", legalName: "Lenox Plaza Association, Inc.", addressLines: ["123 Main St", "Brooklyn, NY 11201"],
      accent: "#336699", contactLine: "board@lenox.example · 555-0100", icon: null,
    });
    expect(brand.logo).toEqual(new Uint8Array(PNG));
    expect(request.mock.calls.map((c) => c[0])).toEqual([{ id: "logo", query: { width: 300, format: "png", fit: "inside" } }]);
  });

  it("falls back to the icon when there is no logo", async () => {
    const brand = await documentBrand(org({ icon: { id: "icon" } }));
    expect(brand.logo).toBeNull();
    expect(brand.icon).toEqual(new Uint8Array(PNG));
  });

  it("answers the name alone when there is neither, or no settings at all", async () => {
    expect(await documentBrand(org())).toMatchObject({ logo: null, icon: null });
    expect(await documentBrand({ id: "org-2", name: "Bare" })).toEqual({
      name: "Bare", legalName: null, addressLines: [], accent: null, logo: null, icon: null, contactLine: null,
    });
    expect(request).not.toHaveBeenCalled();
  });

  it("never throws on an image it cannot read or draw, and tries it again next time", async () => {
    await expect(documentBrand(org({ logo: "gone" }))).resolves.toMatchObject({ logo: null, icon: null });
    expect((await documentBrand(org({ logo: "svg", icon: "icon" }))).icon).toEqual(new Uint8Array(PNG));
    files.set("gone", PNG);
    expect((await documentBrand(org({ logo: "gone" }))).logo).not.toBeNull();
  });

  it("reads each community's file once, and a new file at once", async () => {
    await Promise.all([documentBrand(org({ logo: "logo" })), documentBrand(org({ logo: "logo" }))]);
    await documentBrand(org({ logo: "logo" }));
    expect(request).toHaveBeenCalledTimes(1);
    await documentBrand(org({ logo: "icon" }));
    await documentBrand({ ...org({ logo: "logo" }), id: "org-2" });
    expect(request).toHaveBeenCalledTimes(3);
  });
});
