// The catalogue of module keys, with no Vue or Nuxt imports, so server routes
// (the modules PATCH and the ops feature-lock route) can read it. The reactive
// `useModules()` composable lives in core/app/composables/useModules.ts and
// re-exports everything here.

export type ModuleKey =
  | "feed"
  | "meetings"
  | "polls"
  | "ideas"
  | "requests"
  | "projects"
  | "moderation"
  | "documents"
  | "rules"
  | "governing"
  | "directory"
  | "pets"
  | "vehicles"
  | "leases"
  | "payments"
  | "expenses"
  | "funds"
  | "financial_reports"
  | "email"
  | "board"
  | "channels"
  | "responsibilities"
  | "spaces"
  | "pages"
  | "security"
  | "attention"
  | "ai"
  | "ai_ask"
  | "ai_draft"
  | "ai_notices"
  | "ai_director";


// Core apps are never toggleable — they must always be reachable.
export const CORE_MODULE_KEYS = ["dashboard", "home", "settings"] as const;

/**
 * The catalogue of toggleable modules, grouped the way Settings → Modules shows
 * them. Lives here rather than in the form because two screens now need it: the
 * form renders it, and the Settings health strip counts how many of them are on.
 * Two hand-kept copies of this list would drift the moment a module is added,
 * and the strip would quietly report "12 of 17" forever.
 *
 * Core apps (dashboard, home, settings) are intentionally absent — never off.
 */
export interface ModuleDefinition {
  key: string;
  label: string;
  description: string;
  /** A child switch: off whenever its parent is off or locked (spec 6a). */
  parent?: string;
}

export interface ModuleGroup {
  label: string;
  description: string;
  modules: ModuleDefinition[];
}

export const MODULE_GROUPS: ModuleGroup[] = [
  {
    label: "Community",
    description: "Social and engagement features for residents.",
    modules: [
      { key: "feed", label: "Building Feed", description: "Community posts and activity feed (shown as a Dashboard tab)." },
      { key: "meetings", label: "Meetings", description: "Agendas, minutes, and RSVPs." },
      { key: "polls", label: "Decisions", description: "Community polls and ballots." },
      { key: "ideas", label: "Ideas", description: "Members share ideas; the board moves them to a vote or a project." },
      { key: "pages", label: "Pages", description: "Pages: your own pages for members or the public, with live decisions, ideas, documents and maps." },
      { key: "requests", label: "Requests", description: "Maintenance and service tickets." },
      { key: "moderation", label: "Moderation", description: "Comment reports and review queue." },
    ],
  },
  {
    label: "Work",
    description: "What someone has to act on and see through.",
    modules: [
      { key: "projects", label: "Projects", description: "Track capital and maintenance projects, with budgets, vendors and updates." },
    ],
  },
  {
    label: "Records",
    description: "Documents and resident record-keeping.",
    modules: [
      { key: "documents", label: "Documents", description: "Shared files and document library." },
      { key: "files", label: "Storage", description: "Dropbox-style file manager for the org's raw folders and files (Documents is the curated, published library)." },
      { key: "rules", label: "Rules", description: "By-laws, CC&Rs, and searchable governance." },
      { key: "governing", label: "Governing Documents", description: "The recorded declaration, by-laws and amendments, word for word, with search." },
      { key: "directory", label: "Directory", description: "Members, units, and teams." },
      { key: "vendors", label: "Vendors", description: "Service-provider directory (management, attorney, elevator, …), member-visible per vendor." },
      { key: "pets", label: "Pets", description: "Pet registration records." },
      { key: "vehicles", label: "Vehicles", description: "Vehicle and parking records." },
      { key: "leases", label: "Leases", description: "Tenant lease records." },
      { key: "spaces", label: "Spaces", description: "Spaces: parking, storage and other spaces assigned to units, with maps." },
      { key: "responsibilities", label: "Responsibilities", description: "Who handles what: the register of standing jobs, and the version owners read when the board publishes it." },
      { key: "security", label: "Building access", description: "Building access: door activity and camera snapshots from your access and camera systems. Paid add-on." },
    ],
  },
  {
    label: "Money",
    description: "Dues, payments, and expense tracking.",
    modules: [
      { key: "payments", label: "Payments", description: "Resident dues and online payments." },
      { key: "expenses", label: "Expenses", description: "Track money out (vendors, bills)." },
      { key: "financial_reports", label: "Financial reports", description: "Budgets, statements and audits posted for owners and the board." },
    ],
  },
  {
    label: "Internal",
    description: "Admin and board tools, not member-facing.",
    modules: [
      { key: "channels", label: "Channels", description: "Internal chat for admins and board, with per-channel member invites." },
      { key: "attention", label: "Worth a look", description: "Notices worked out from your records, like overdue items and stale requests. No AI and no credits." },
    ],
  },
  {
    label: "Other",
    description: "Additional tools.",
    modules: [
      { key: "board", label: "Board", description: "Board member roster and terms." },
      { key: "email", label: "Communications", description: "Email broadcasts, newsletters, alerts, templates, and delivery activity." },
    ],
  },
  {
    label: "Assistant",
    description: "AI help for your board and staff. Off means no AI anywhere in this community.",
    modules: [
      { key: "ai", label: "Assistant", description: "The master switch. Off hides every AI feature and stops AI spend." },
      { key: "ai_ask", parent: "ai", label: "Ask and search", description: "Ask a question in Search and open the assistant panel." },
      { key: "ai_draft", parent: "ai", label: "Draft with AI", description: "Draft messages, notices and minutes for you to edit." },
      { key: "ai_notices", parent: "ai", label: "Notices", description: "Awareness chips and proposed actions, including the daily sweep." },
      { key: "ai_director", parent: "ai", label: "Director", description: "The Director layer in the Board Room and the home stacks." },
    ],
  },
];

/** Every toggleable module key, flattened. */
export const ALL_MODULE_KEYS: string[] = MODULE_GROUPS.flatMap((g) =>
  g.modules.map((m) => m.key),
);
