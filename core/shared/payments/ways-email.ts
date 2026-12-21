/**
 * The ways to pay as an email says them (docs/spec-payment-options.md §8): the
 * same lines as every other surface (`waysLines`), everything escaped, plain
 * selectable text. The online section is left out: the email's button is the
 * online way. Pure.
 */
import { waysLines, type WaysToPay } from "./ways";

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The lines without the online one; none when there is nothing to send money to. */
export function emailWaysLines(ways: WaysToPay | null | undefined): string[] {
  return ways ? waysLines({ ...ways, online: null }) : [];
}

/** Rows for a content partial's table. */
export function waysEmailRows(ways: WaysToPay | null | undefined): string {
  const lines = emailWaysLines(ways);
  if (!lines.length) return "";
  const cell = (text: string, style: string) => `<tr>
              <td colspan="2" style="${style}">${esc(text)}</td>
            </tr>`;
  return [
    cell("Ways to pay", "padding:12px 0 2px;font-weight:600;"),
    ...lines.map((l) => (l.startsWith("  ") ? cell(l.trim(), "padding:2px 0 2px 12px;") : cell(l, "padding:4px 0 2px;"))),
  ].join("\n            ");
}

/** The `{{ways_to_pay}}` merge field: the lines, broken for HTML. */
export function waysMergeValue(ways: WaysToPay | null | undefined): string {
  return ways ? waysLines(ways).map((l) => esc(l.trim())).join("<br />") : "";
}
