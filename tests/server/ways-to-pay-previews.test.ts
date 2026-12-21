/**
 * The dues reminder and the statement PDF with the ways-to-pay block, for one
 * Zelle address, one per fund and none (docs/spec-payment-options.md §8).
 * `WAYS_PREVIEWS=1` also writes them to docs/notes/ways-to-pay-previews/.
 * Nothing is sent.
 */
import { describe, it, expect } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { reminderEmail, sampleReminders } from "#core/server/utils/reminder-email";
import { buildEmailHtml } from "#core/server/utils/email-templates-mjml";
import { renderMoneyPdf } from "#core/server/utils/money-pdf";
import { householdWays } from "#core/shared/payments/household";
import type { MoneyPdfDoc } from "#core/shared/reporting/receipt-pdf";
import { WAYS_CASES, waysCase } from "../fixtures/ways-cases";

const DIR = resolve(__dirname, "../../docs/notes/ways-to-pay-previews");
const save = process.env.WAYS_PREVIEWS === "1";
const write = (name: string, data: string | Buffer) => {
  if (!save) return;
  mkdirSync(DIR, { recursive: true });
  writeFileSync(`${DIR}/${name}`, data);
};

const waysOf = (name: keyof typeof WAYS_CASES) =>
  householdWays(waysCase(name), { today: "2027-01-10", billUrl: "https://app.test/lenox/payments", onlineUrl: "https://app.test/pay/sample", include: "open" });

const reminderHtml = (name: keyof typeof WAYS_CASES, layout: "light" | "classic") => {
  const parts = reminderEmail(sampleReminders("Lenox Plaza")["reminder-dues"], waysOf(name));
  return buildEmailHtml({
    organization: { id: "sample", name: "Lenox Plaza", slug: "lenox", settings: layout === "classic" ? { email_layout: "classic" } : {} } as any,
    subject: parts.heading,
    content: parts.bodyHtml,
    emailType: parts.emailType,
    directusUrl: "https://directus.test",
    appUrl: "https://app.test",
    // The sender adds the button from the community's address; a sample one here.
    contentPartial: { ...parts.contentPartial!, vars: { ...parts.contentPartial!.vars, greeting: "Hello Jordan,", ctaHref: "https://app.test/pay/sample", ctaLabel: parts.cta.label, buttonBg: "#333333", buttonColor: "#ffffff" } },
  });
};

describe.each(Object.keys(WAYS_CASES) as Array<keyof typeof WAYS_CASES>)("previews: %s", (name) => {
  it.each(["light", "classic"] as const)("dues reminder, %s layout", (layout) => {
    const html = reminderHtml(name, layout);
    write(`reminder-${name}-${layout}.html`, html);
    expect(html.includes("Ways to pay")).toBe(name !== "none");
    expect(html.includes("roof@example.org")).toBe(name === "perFund");
  });

  it("statement PDF", async () => {
    const ways = waysOf(name);
    const doc: MoneyPdfDoc = {
      kind: "Statement",
      title: "Statement",
      subtitle: "Unit 4B",
      kpis: [{ label: "Balance", value: "$500.00" }],
      tables: [],
      footer: "",
      filename: "statement.pdf",
      ...(ways.empty || !ways.order.length ? {} : { ways: { ways } }),
    };
    const pdf = await renderMoneyPdf(doc, { name: "Lenox Plaza" } as any);
    write(`statement-${name}.pdf`, pdf);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  });
});
