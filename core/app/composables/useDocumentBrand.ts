// useDocumentBrand — the community's brand for a PDF drawn in the browser
// (docs/plan-branded-documents.md §3.3). Name, address and colour come from the
// community record the page already holds; the logo's bytes come from
// GET /api/org/brand/document-logo.png. Nothing is read until a PDF is asked
// for, and nothing here throws: a mark that cannot be read leaves the name alone.
import type { DocumentBrand } from "../../shared/documents/letterhead";
import { addressLines } from "../../shared/money/launch-kit";

const FIELDS = ["id", "name", "legal_name", "street_address", "city", "state", "zip", "email", "phone", "settings.colors"];

const textOf = (v: unknown): string => String(v ?? "").trim();

export function useDocumentBrand(orgId: Ref<string | null | undefined>) {
  const { activeHoa } = useActiveHoa();
  const { get } = useDirectusItems("hoa_organizations");

  /** The page's own record of the community; read by id when the page holds another. */
  async function record(id: string): Promise<Record<string, any>> {
    const held = activeHoa.value as Record<string, any> | null;
    if (held?.id === id && held.settings && typeof held.settings === "object") return held;
    return ((await get(id, { fields: FIELDS }).catch(() => null)) ?? {}) as Record<string, any>;
  }

  async function mark(id: string): Promise<Pick<DocumentBrand, "logo" | "icon">> {
    try {
      const res = await $fetch.raw<ArrayBuffer>("/api/org/brand/document-logo.png", { query: { orgId: id }, responseType: "arrayBuffer" });
      const bytes = new Uint8Array(res._data as ArrayBuffer);
      return res.headers.get("x-brand-mark") === "icon" ? { logo: null, icon: bytes } : { logo: bytes, icon: null };
    } catch {
      return { logo: null, icon: null };
    }
  }

  async function read(): Promise<DocumentBrand> {
    const id = textOf(orgId.value);
    const [org, images] = id ? await Promise.all([record(id), mark(id)]) : [{} as Record<string, any>, { logo: null, icon: null }];
    return {
      name: textOf(org.name) || "Community",
      legalName: textOf(org.legal_name) || null,
      addressLines: addressLines({ line1: org.street_address, city: org.city, state: org.state, zip: org.zip }),
      accent: textOf(org.settings?.colors?.[0]?.primary) || null,
      ...images,
      contactLine: [textOf(org.email), textOf(org.phone)].filter(Boolean).join(" · ") || null,
    };
  }

  return { read };
}
