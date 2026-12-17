/**
 * The words the page editor shows for a page's settings (docs/spec-pages.md,
 * "Who sees a page", "Nav"). Pure; one place so the list and the editor agree.
 */
import type { PageNavSlot, PageStatus, PageVisibility } from "./records";
import type { CompareTone, LivePageBlockType, WrittenPageBlockType } from "./blocks";

export const PAGE_STATUS_TEXT: Record<PageStatus | string, string> = {
  draft: "Draft",
  published: "Published",
};

export const PAGE_VISIBILITY_TEXT: Record<PageVisibility | string, string> = {
  public: "Public",
  members: "Members",
  owners: "Owners",
  tenants: "Tenants",
  board: "Board",
};

/** What each visibility means, for the settings sheet. */
export const PAGE_VISIBILITY_HINT: Record<PageVisibility, string> = {
  public: "Anyone on the internet, signed in or not. Written sections only.",
  members: "Every active member of the community.",
  owners: "Owners only.",
  tenants: "Tenants only.",
  board: "Board members only.",
};

export const PAGE_NAV_SLOT_TEXT: Record<PageNavSlot | string, string> = {
  none: "Link only",
  pages: "Pages list",
  pinned: "Pinned",
  public_menu: "Site menu",
};

export const PAGE_NAV_SLOT_HINT: Record<PageNavSlot, string> = {
  none: "Not listed anywhere; reachable by its link.",
  pages: "Listed on the community's Pages list.",
  pinned: "Its own entry in the member menu (up to 3 pages), and on the Pages list.",
  public_menu: "A link in the public site's menu. Public pages only.",
};

/** The written sections beyond `content` (docs/spec-page-themes.md §2). */
export const WRITTEN_BLOCK_TEXT: Record<Exclude<WrittenPageBlockType, "content">, { label: string; icon: string; desc: string }> = {
  faq: { label: "FAQ", icon: "lucide:circle-help", desc: "Questions that open to show their answers." },
  banner: { label: "Banner", icon: "lucide:image", desc: "The page's title over its cover photo, at the top. One per page." },
  info_cards: { label: "Info cards", icon: "lucide:layout-grid", desc: "Short cards: rooms, access codes, how-tos, rules." },
  option_cards: { label: "Option cards", icon: "lucide:square-check", desc: "Choices side by side with photos, and an optional email vote." },
  compare: { label: "Comparison", icon: "lucide:table", desc: "A table comparing up to four things." },
  // Placed by HOA Connect, never offered in the editor's list of sections.
  custom: { label: "Custom section", icon: "lucide:sparkles", desc: "A section HOA Connect built for this community." },
};

export const COMPARE_TONE_TEXT: Record<CompareTone, string> = {
  none: "No mark",
  good: "Good",
  warn: "Caution",
  bad: "Bad",
};

export const VOTE_NOT_COUNTED_TEXT = "Votes arrive in this inbox and are not counted here. For a counted vote use a Decision.";

export const LIVE_BLOCK_TEXT: Record<LivePageBlockType, { label: string; icon: string; desc: string; missing: string }> = {
  decision: {
    label: "Decision",
    icon: "lucide:vote",
    desc: "A decision with its options, status and closing date, and a button to vote.",
    missing: "This decision no longer exists",
  },
  ideas: {
    label: "Ideas board",
    icon: "lucide:lightbulb",
    desc: "The ideas members would see on the board, newest or most supported.",
    missing: "This idea category no longer exists",
  },
  documents: {
    label: "Documents",
    icon: "lucide:file-text",
    desc: "The published documents in a category or folder.",
    missing: "This document category no longer exists",
  },
  space_map: {
    label: "Space map",
    icon: "lucide:map",
    desc: "A map of spaces as each member sees it: their own highlighted.",
    missing: "This map no longer exists",
  },
};
