// @vitest-environment node
/**
 * The register's PDF renders on the server with jsPDF (core/server/utils/register-pdf.ts).
 * The document's contents are tested in responsibilities-routes.test.ts; this
 * proves the bytes are a PDF, with an empty category and an empty Who cell.
 */
import { describe, it, expect } from "vitest";
import { renderRegisterPdf } from "#core/server/utils/register-pdf";
import type { DocumentBrand } from "#core/shared/documents/letterhead";

const brand: DocumentBrand = {
  name: "1033 Lenox",
  legalName: null,
  addressLines: [],
  accent: "#1c5678",
  logo: null,
  icon: null,
  contactLine: null,
};

describe("renderRegisterPdf", () => {
  it("draws a PDF", async () => {
    const buf = await renderRegisterPdf(
      {
      title: "Who handles what",
      subtitle: "As of December 9, 2026",
      head: ["Job", "Who", "Cadence", "Basis", "Last verified"],
      sections: [
        { title: "Finance", body: [["Reconciles bank statements", "Treasurer (vacant)", "Monthly", "Unknown", "Never"], ["Pest control", "", "Monthly", "Unknown", "Never"]] },
        { title: "Building", body: [] },
      ],
      footer: "Generated 2026-11-15 · HOA Connect",
      filename: "responsibilities-1033-lenox-2026-12-09.pdf",
      },
      brand
    );
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(1000);
  });
});
