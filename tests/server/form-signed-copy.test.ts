// @vitest-environment node
/**
 * The signed copy renders on the server with jsPDF on the community's letterhead
 * (core/server/utils/form-signed-copy.ts). This proves the bytes are a PDF with
 * the letterhead's brand alone (no logo, no icon) and with a name it must wrap.
 */
import { describe, it, expect } from "vitest";
import { renderSignedCopyPdf, type SignedCopy } from "#core/server/utils/form-signed-copy";
import type { DocumentBrand } from "#core/shared/documents/letterhead";

const copy: SignedCopy = {
  formTitle: "Pet registration — Lenox",
  description: "Tell the board about any pet kept in the unit.",
  memberName: "Jane Doe",
  signedName: "Jane Doe",
  signedAt: "2026-12-10T14:05:00.000Z",
  ip: "203.0.113.7",
  userAgent: "Mozilla/5.0",
};

const brand: DocumentBrand = {
  name: "1033 Lenox Condominium Association with a very long community name",
  legalName: null,
  addressLines: ["1033 Lenox Ave", "Springfield, IL 62701"],
  accent: "#b8860b",
  logo: null,
  icon: null,
  contactLine: null,
};

describe("renderSignedCopyPdf", () => {
  it("draws a PDF on the letterhead", async () => {
    const buf = await renderSignedCopyPdf(copy, brand);
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(1000);
  });

  it("draws a PDF with no description and a member record that differs from the signer", async () => {
    const buf = await renderSignedCopyPdf({ ...copy, description: null, memberName: "Jane Q. Doe", ip: null, userAgent: null }, brand);
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
  });
});
