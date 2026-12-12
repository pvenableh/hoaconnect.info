// Structured org-context for the AI assistant: the community's PROFILE (name,
// type, place, about, brand and board identity) as a plain-text block placed in
// the chat system prompt with cache_control, so it caches across a
// conversation's turns.
//
// Profile only, byte-stable (P7, docs/plan-ai-access.md §3.6). It used to list
// the latest six emails, documents, rules and meetings whatever was asked, so a
// sent announcement rewrote the cached prefix and the rows were rarely the ones
// the question needed. Those now arrive per question, from guided search, after
// the cache breakpoint (chat.post.ts).
//
// Best-effort: each section is fetched independently and a failure degrades to
// an omitted section, never a thrown request. getTypedDirectus is auto-imported
// from server/utils/directus.ts; SDK query helpers come from @directus/sdk.

import { readItem } from "@directus/sdk";

/** Trim + collapse whitespace and cap a free-text field for the prompt. */
function clip(s: unknown, max = 160): string {
  const t = String(s ?? "")
    .replace(/<[^>]+>/g, " ") // strip any HTML
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/**
 * Build the cacheable org-context block for the chat system prompt. Returns a
 * compact plain-text summary of the org and its recent content, or a minimal
 * stub if everything failed (the assistant still works, just less org-aware).
 */
export async function gatherOrgContext(orgId: string): Promise<string> {
  const directus = getTypedDirectus();
  const lines: string[] = [];

  // ── Org profile ────────────────────────────────────────────────────────
  try {
    const org = (await directus.request(
      readItem("hoa_organizations", orgId, {
        fields: [
          "name",
          "legal_name",
          "type",
          "city",
          "state",
          { settings: ["title", "description"] },
        ],
      })
    )) as {
      name?: string | null;
      legal_name?: string | null;
      type?: string | null;
      city?: string | null;
      state?: string | null;
      settings?: { title?: string | null; description?: string | null } | null;
    };
    const where = [org.city, org.state].filter(Boolean).join(", ");
    lines.push(
      `Association: ${org.name ?? "(unnamed)"}${org.legal_name && org.legal_name !== org.name ? ` (legal: ${org.legal_name})` : ""}`
    );
    if (org.type) lines.push(`Type: ${org.type}`);
    if (where) lines.push(`Location: ${where}`);
    const blurb = org.settings?.description || org.settings?.title;
    if (blurb) lines.push(`About: ${clip(blurb, 240)}`);
  } catch {
    /* org profile unavailable — non-fatal */
  }

  // ── Brand / location / amenities / board identity ────────────────────────
  // Same sources the public landing renders. Appended here so it caches with
  // the rest of the org context (via the context broker).
  try {
    const brand = await getBrandContext(orgId);
    if (brand) lines.push("", brand);
  } catch {
    /* brand identity unavailable — non-fatal */
  }

  if (!lines.length) {
    return "No additional association context is available right now.";
  }
  return [
    "The following is current context about this community association. Use it to answer",
    "questions accurately. If something isn't here, say so rather than inventing it.",
    "",
    ...lines,
  ].join("\n");
}
