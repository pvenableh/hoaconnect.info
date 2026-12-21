/**
 * The Zelle codes of a household's groups, inline (docs/spec-payment-options.md
 * §5): for a page or an email with no session, never a public file address.
 * Only accounts the ways actually show; a file that will not load is left out.
 */
import { readAssetArrayBuffer } from "@directus/sdk";
import type { WaysToPay } from "#core/shared/payments/ways";

/** Pay-to account id → the PNG's bytes. */
export async function qrBytes(ways: WaysToPay, payTo: any[]): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  for (const send of ways.groups.flatMap((g) => g.sends)) {
    const id = send.qr?.payToId;
    const file = id ? payTo.find((a) => String(a.id) === id)?.zelle_qr : null;
    if (!id || !file || out.has(id)) continue;
    try {
      const bytes = await getTypedDirectus().request((readAssetArrayBuffer as any)(String(file.id ?? file)));
      out.set(id, Buffer.from(bytes as ArrayBuffer));
    } catch (e: any) {
      console.warn("[ways-qr] code not read", { payToId: id, message: e?.message ?? String(e) });
    }
  }
  return out;
}

export async function inlineQr(ways: WaysToPay, payTo: any[]): Promise<Record<string, string>> {
  const bytes = await qrBytes(ways, payTo);
  return Object.fromEntries([...bytes].map(([id, b]) => [id, `data:image/png;base64,${b.toString("base64")}`]));
}
