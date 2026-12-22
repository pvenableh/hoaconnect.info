/**
 * The app registry — the ONLY source of nav entries (docs/spec-capability-nav.md,
 * plan §2.2: "navigation is the capability matrix, rendered").
 *
 * The dock (and its Apps card on a phone), the section pills, Spotlight,
 * `module.global.ts` and the `nav-gate` middleware all read these entries, so a
 * destination cannot be offered by one surface and refused by another.
 *
 * Each entry names what it `needs`; every need must hold. The hat picks a
 * LAYOUT (which entries are offered, in what order); it never satisfies a need.
 * Access comes only from admin, a capability or an area's work switch.
 *
 * Pure: no Vue, no Directus. Callers build a `NavContext` from the role context.
 */
import type { Capability } from "../permissions";
import { AREA_KEYS, type AreaKey } from "../transition/grants";
import { FINANCE_FEATURES } from "../finance/levels";

export type NavNeed =
  | { admin: true }
  /** Admin holds every capability, so a capability entry also admits admins. */
  | { capability: Capability }
  /** `areas[k].canWork`; a list means any one of them; "any" = at least one area. */
  | { area: AreaKey | readonly AreaKey[] | "any" }
  | { residency: "owner" | "tenant" | "any" }
  /** The community's module toggle. A list means any one of them is on. */
  | { module: string | readonly string[] }
  /** A boolean on the organization; unset counts as true. */
  | { orgFlag: "show_board" | "owners_see_finances" | "month_totals_on" }
  /**
   * Messages (channels and DMs): an admin, a board seat, or anyone invited
   * into a channel here (`NavContext.chat`). The channel-access middleware
   * admits the same people to the pages.
   */
  | { chat: true }
  /**
   * A past books helper grant that holds now (docs/spec-past-books.md PB.11,
   * `NavContext.pastHelper`): Past Years only. The routes check the grant again.
   */
  | { pastHelper: true }
  /**
   * A property manager the board lets manage past books helpers
   * (`NavContext.pastManager`, PB.11a): Past Years, without the bookkeeper grant.
   */
  | { pastManager: true }
  /**
   * Any right over the books (docs/spec-month-close.md §7: see, check, sign off, approve), held now by the person
   * (`NavContext.booksGrant`): an accountant, an adviser, a manager with the billing grant. Finances only.
   */
  | { booksGrant: true }
  /**
   * Any one of them holds. Unlike a bare `module` need, a module named in here
   * is also checked by nav-gate (meetsAccess), so it closes the page too.
   */
  | { any: readonly NavNeed[] }
  /** Every one of them holds (an owner AND the community's switch, inside an `any` with a board capability). */
  | { all: readonly NavNeed[] };

/**
 * What an entry is for (docs/plan-operate-first-ux.md §3.1): building the
 * community once (`setup`), or running it day to day (`operate`). A layout
 * reads it; access never does.
 */
export type NavKind = "setup" | "operate";

/** The apps and Setup (docs/spec-calm-shell.md §2c). Setup sits at the rail's foot. */
export type NavAppId = "today" | "work" | "money" | "community" | "messages" | "homes" | "setup";

export interface NavEntry {
  id: string;
  /** The app the entry belongs to (calm shell P4a). A hub root is the app itself, so its own app is where it sits. */
  app: NavAppId;
  /** The group inside the app (a key of `NAV_APPS[app].groups`), or none. */
  group?: string;
  /**
   * Set on one of Community's five pages (docs/plan-community-simple.md §2): the page stands for its
   * tabs (`tabsOf`), shows when any of them is open to the viewer, and opens on the first. It carries
   * no gate and covers no route of its own: the entries its tabs are made from do both.
   */
  tabHub?: NavTabHub;
  kind: NavKind;
  /**
   * The destination's one name: the dock, the pill, the page title and Search
   * all print it, at every width (plan-operate-first-ux §3.3). No short form.
   */
  label: string;
  /** lucide name, without the i-lucide- prefix. */
  icon: string;
  /** Org-relative. A hub's path is only its fallback; it opens on its first pill. */
  path: string;
  needs: readonly NavNeed[];
  /** Set on a pill: the id of the hub it sits under. */
  section?: string;
  /**
   * A Setup step whose page belongs to another app (Building, Members, Board): a pill while the
   * community is setting up, left out of Setup's pills once it runs. Search still finds it.
   */
  setupOnly?: true;
  /** Prefixes that mark the entry active ("__root__" = exactly "/"). Defaults to its path. */
  match?: readonly string[];
  /** Extra prefixes its module gate covers (legacy URLs with no entry of their own). */
  routes?: readonly string[];
  /**
   * In the member layout, the entry this one takes the place of when it shows
   * (a helper's Projects manages; the resident one only reads). docs/spec-delegation.md.
   */
  replaces?: string;
  description?: string;
}

const A = { admin: true } as const;
const mod = (m: string | readonly string[]) => ({ module: m }) as const;
const area = (a: AreaKey | readonly AreaKey[] | "any") => ({ area: a }) as const;
const cap = (c: Capability) => ({ capability: c }) as const;

// ORDER MATTERS inside a hub: a hub opens on its first visible pill.
export const NAV_ENTRIES: readonly NavEntry[] = [
  // ── The manager's queue ────────────────────────────────────────────────────
  // /manage resolves to the first area the manager can work.
  { id: "queue", app: "today", kind: "operate", label: "Queue", icon: "inbox", path: "/manage", needs: [area("any")], match: ["/manage"] },

  // ── A running community's admin: six hubs by job (plan-operate-first-ux §3.2) ──
  // Ids are the old sections' where a hub took over one (dashboard → Today,
  // requests → Work, people → Homes, settings → Setup): their roots, badges and
  // bookmarks keep working. Community and Board are new; they replaced Comms and
  // Records, whose needs named modules and would hide the hub with them off.
  { id: "dashboard", app: "today", kind: "operate", label: "Today", icon: "sun", path: "/", needs: [A], match: ["__root__"] },
  { id: "overview", app: "today", kind: "operate", section: "dashboard", label: "Overview", icon: "layout-dashboard", path: "/", needs: [A], description: "Your community at a glance." },
  // The building feed, its own page since the hybrid home (docs/plan-home-hybrid.md
  // step 16): the home is the stack, tiles and What's new, and an old
  // `/?tab=building` link redirects here. Still a Today pill. Open to everyone
  // the feed module admits, as the /feed route always was.
  { id: "building", app: "today", kind: "operate", section: "dashboard", label: "Building", icon: "building-2", path: "/feed", needs: [mod("feed")], description: "The building feed: announcements, documents and mail as they happen." },

  // Work: everything someone has to act on, in one place.
  { id: "requests", app: "work", kind: "operate", label: "Work", icon: "briefcase", path: "/admin/more", needs: [A], match: ["/admin/more", "/admin/requests", "/admin/projects", "/tasks", "/admin/approvals", "/admin/leads"] },
  { id: "requests-admin", app: "work", kind: "operate", section: "requests", label: "Requests", icon: "clipboard-list", path: "/admin/requests", needs: [A, mod("requests")], description: "Resident maintenance, architectural, and general requests." },
  { id: "projects-admin", app: "work", kind: "operate", section: "requests", label: "Projects", icon: "kanban-square", path: "/admin/projects", needs: [A, mod("projects")], description: "Track community projects and tasks to completion." },
  { id: "tasks-admin", app: "work", kind: "operate", section: "requests", label: "Tasks", icon: "circle-check-big", path: "/tasks", needs: [A], description: "The tasks assigned to you, overdue first." },
  { id: "approvals-admin", app: "work", kind: "operate", section: "requests", label: "Approvals", icon: "clipboard-check", path: "/admin/approvals", needs: [A], description: "Review resident-submitted changes to contact info, mailing address, vehicles, and pets." },
  { id: "leads", app: "work", kind: "operate", section: "requests", label: "Leads", icon: "inbox", path: "/admin/leads", needs: [A], description: "Inquiries from your public site's contact form." },

  // Money: whoever holds money:read (admins and every board seat). What each
  // may do on a page is the server's (money:enter, the approval rule), so the
  // pages show only those controls (docs/spec-money-approvals.md).
  { id: "payments", app: "money", kind: "operate", label: "Money", icon: "wallet", path: "/admin/payments", needs: [cap("money:read"), mod(["payments", "expenses", "financial_reports"])], match: ["/admin/payments", "/admin/receivables", "/admin/payouts", "/admin/budget", "/admin/bank", "/admin/past-years", "/admin/quickbooks", "/admin/ways-to-pay", "/admin/transfers", "/admin/expenses", "/approvals", "/admin/financial-reports"] },
  { id: "payments-admin", app: "money", group: "coming-in", kind: "operate", section: "payments", label: "Payments", icon: "wallet", path: "/admin/payments", needs: [cap("money:read"), mod("payments")], description: "Dues, assessments, and statements." },
  // Receivables (docs/spec-receivables.md §6): the open charges, payments, deposits,
  // aging and statements. The module is the level's (`receivables`, Collect and up);
  // who may record or reverse is the server's, so the page shows only those controls.
  { id: "receivables-admin", app: "money", group: "coming-in", kind: "operate", section: "payments", label: "Receivables", icon: "hand-coins", path: "/admin/receivables", routes: ["/admin/payouts"], needs: [cap("money:read"), mod("receivables")], description: "Record checks, deposits, who owes what, and statements." },
  // Budget (docs/plan-finance-dashboard.md §5a): an amount per category per year,
  // for the admin and the Treasurer. Finances goes above it (spec §1).
  { id: "finances-admin", app: "money", group: "books", kind: "operate", section: "payments", label: "Finances", icon: "chart-no-axes-column", path: "/finances", needs: [cap("money:read"), { any: [mod(["expenses", "financial_reports"])] }], description: "Where the money came from and where it went, by category and month." },
  { id: "budget-admin", app: "money", group: "books", kind: "operate", section: "payments", label: "Budget", icon: "calculator", path: "/admin/budget", needs: [cap("money:bill"), { any: [mod(["expenses", "financial_reports"])] }], description: "An amount per category for each year, and what the board adopted." },
  // Bank (docs/spec-bank-accounts.md §6): the feed, matches and balances. The module is the
  // level's (`bank_feed`, Track); who reads it is money:read, and the routes decide the rest.
  { id: "bank-admin", app: "money", group: "books", kind: "operate", section: "payments", label: "Bank", icon: "landmark", path: "/admin/bank", needs: [cap("money:read"), mod("bank_feed")], description: "What the bank says next to your funds, and the matches to confirm." },
  // Past Years (docs/spec-past-books.md §14): the worksheet for months before the books'
  // start, beside the feed. No bank link needed, so payments or funds, not bank_feed;
  // a manager's door (the bookkeeper grant, or the helpers switch) is the tied `past-years-mgr` entry.
  { id: "past-years-admin", app: "money", group: "books", kind: "operate", section: "payments", label: "Past Years", icon: "history", path: "/admin/past-years", needs: [cap("money:read"), mod(["payments", "funds"])], description: "Label the bank statements from before your books start." },
  // QuickBooks status for whoever reads money (docs/spec-quickbooks.md §3): every board seat
  // reads the status and the sync log; what else shows is the status answer's `access`.
  { id: "quickbooks-admin", app: "money", group: "books", kind: "operate", section: "payments", label: "QuickBooks", icon: "book-open-check", path: "/admin/quickbooks", needs: [cap("money:read"), mod("quickbooks")], description: "What QuickBooks sent last, and whether the copy is up to date." },
  // Ways to pay for whoever reads money (docs/spec-payment-options.md §6.1).
  { id: "ways-to-pay-admin", app: "money", group: "books", kind: "operate", section: "payments", label: "Ways to pay", icon: "hand-coins", path: "/admin/ways-to-pay", needs: [cap("money:read"), mod("payments")], description: "How members can pay, and where the money is sent." },
  { id: "transfers-admin", app: "money", group: "books", kind: "operate", section: "payments", label: "Transfers", icon: "arrow-left-right", path: "/admin/transfers", needs: [cap("money:read"), mod("funds")], description: "Money in the wrong account, and loans between funds." },
  { id: "expenses", app: "money", group: "going-out", kind: "operate", section: "payments", label: "Expenses", icon: "receipt", path: "/admin/expenses", needs: [cap("money:read"), mod("expenses")], description: "Track and categorize community expenses." },
  // Money approvals: the same page twice, as a pill in the Money hub and as a
  // member-layout slot after Money (a board seat's dock). Entries that tie on a
  // path are any-of for the gate; both need the same here.
  { id: "money-approvals-admin", app: "money", group: "going-out", kind: "operate", section: "payments", label: "Approvals", icon: "stamp", path: "/approvals", needs: [cap("money:read"), mod(["payments", "expenses"])], description: "Spending and voids waiting on the board." },
  // Reference reports (docs/spec-finance-levels.md §6): the only pill a Records
  // community's Money hub keeps. Writers' controls are the server's (money:enter
  // or the Documents grant); the manager's door is the tied entry below.
  { id: "financial-reports-admin", app: "money", group: "books", kind: "operate", section: "payments", label: "Reports", icon: "file-chart-column", path: "/admin/financial-reports", needs: [cap("money:read"), mod("financial_reports")], description: "Budgets, statements and audits posted for owners and the board." },

  // Community: what the community says and reads together.
  { id: "community", app: "community", kind: "operate", label: "Community", icon: "messages-square", path: "/admin/communications", needs: [A], match: ["/admin/communications", "/admin/email", "/admin/announcements", "/polls", "/ideas", "/admin/meetings", "/admin/presentations", "/meetings", "/admin/documents", "/documents", "/admin/files", "/admin/moderation", "/admin/pages"] },
  { id: "email", app: "community", kind: "operate", section: "community", label: "Email", icon: "mail", path: "/admin/communications", needs: [A, mod("email")], routes: ["/admin/email"], description: "Compose and send to your community." },
  // ── Community's five pages (docs/plan-community-simple.md §2), in order, no group headings ──
  // Each stands for its tabs: it shows when `tabsOf` holds one for the viewer and `path` is only its
  // fallback (`pageHome` resolves it). `match` is every route the page and its old pills live on, so
  // the rail marks the page on any of them. They gate nothing (see `coveredPrefixes`).
  { id: "page-meetings", app: "community", kind: "operate", tabHub: "meetings", label: "Meetings", icon: "calendar-days", path: "/meetings", needs: [], match: ["/meetings", "/admin/meetings", "/manage/meetings", "/presentations", "/admin/presentations", "/manage/presentations", "/admin/boardroom"], description: "Upcoming and past meetings, minutes, and the live room." },
  { id: "page-decisions", app: "community", kind: "operate", tabHub: "decisions", label: "Decisions", icon: "vote", path: "/polls", needs: [], match: ["/polls", "/ideas", "/admin/polls", "/manage/polls"], description: "Ideas, open votes and closed votes." },
  { id: "page-email", app: "community", kind: "operate", tabHub: "email", label: "Email", icon: "mail", path: "/admin/communications", needs: [], match: ["/admin/communications", "/manage/communications", "/admin/email", "/admin/announcements"], description: "Compose and send to your community." },
  { id: "page-library", app: "community", kind: "operate", tabHub: "library", label: "Library", icon: "library-big", path: "/documents", needs: [], match: ["/documents", "/admin/documents", "/governing", "/rules", "/admin/files"], description: "Documents, governing documents, house rules and files." },
  { id: "page-board", app: "community", kind: "operate", tabHub: "board", label: "Board", icon: "landmark", path: "/board", needs: [], match: ["/board", "/responsibilities", "/admin/responsibilities", "/ledger", "/admin/ledger"], description: "The roster, who handles what, and the ledger." },
  // Messages: its own app (plan-earnest-shell-parity P3). Its page is the inbox
  // (plan-inbox-and-presence §2.3), for every role: the threads I follow, the
  // board room and my direct messages. No hub: every layout lists it as a page
  // of its own. It gates nothing; `match` lights Messages in a room too.
  { id: "inbox", app: "messages", kind: "operate", label: "Messages", icon: "messages-square", path: "/inbox", needs: [], match: ["/inbox", "/admin/channels"], description: "Replies on what you're part of, the board room and direct messages." },
  // The board room and direct messages (/admin/channels/[channel]): listed by no
  // layout, kept for the gate the rooms have always had.
  { id: "channels", app: "messages", kind: "operate", label: "Messages", icon: "messages-square", path: "/admin/channels", needs: [{ chat: true }, mod("channels")], description: "Channels and direct messages for the board, committees and anyone invited." },
  // Polls has no /admin page: the member route carries the create form and
  // results for anyone the polls routes call a manager.
  { id: "polls-admin", app: "community", kind: "operate", section: "community", label: "Decisions", icon: "vote", path: "/polls", needs: [A, mod("polls")], routes: ["/admin/polls"], description: "Polls and ballots put to the community." },
  // Ideas works in place for whoever runs it (docs/spec-ideas.md, "Pages"):
  // the board page carries the categories sheet and each idea's Board panel.
  { id: "ideas-admin", app: "community", kind: "operate", section: "community", label: "Ideas", icon: "lightbulb", path: "/ideas", needs: [A, mod("ideas")], description: "Ideas members share, moved to a vote or a project." },
  // The community's own pages (docs/spec-pages.md, "Nav"): the list and the editor.
  { id: "pages-admin", app: "community", kind: "operate", section: "community", label: "Pages", icon: "layout-template", path: "/admin/pages", needs: [A, mod("pages")], description: "Your own pages for members or the public, with live decisions, ideas, documents and maps." },
  { id: "meetings-admin", app: "community", kind: "operate", section: "community", label: "Meetings", icon: "calendar-days", path: "/admin/meetings", needs: [A, mod("meetings")], routes: ["/admin/presentations"], description: "Agendas, minutes, RSVPs, and votes." },
  { id: "documents-admin", app: "community", kind: "operate", section: "community", label: "Documents", icon: "file-text", path: "/admin/documents", needs: [A, mod("documents")], description: "The curated, published document library." },
  // Raw files sit under Documents (§3.2, D4).
  { id: "storage", app: "community", kind: "operate", section: "community", label: "Storage", icon: "folder", path: "/admin/files", needs: [A, mod("files")], description: "Dropbox-style manager for raw folders and files." },
  { id: "moderation", app: "work", kind: "operate", section: "community", label: "Moderation", icon: "shield-alert", path: "/admin/moderation", needs: [A, mod("moderation")], description: "Review flagged posts, comments, and reports." },

  // Homes: the record you look up (who lives there, what they owe). Defining
  // the units is Setup's (Building).
  { id: "people", app: "homes", kind: "operate", label: "Homes", icon: "house", path: "/admin/people", needs: [A], match: ["/admin/people", "/admin/members", "/admin/units", "/admin/spaces", "/admin/vendors", "/security"] },
  { id: "members", app: "homes", kind: "operate", section: "people", label: "Members", icon: "users-round", path: "/admin/members", needs: [A, mod("directory")], description: "Owners, tenants, and their contact details." },
  { id: "units", app: "homes", kind: "operate", section: "people", label: "Units", icon: "door-closed", path: "/admin/units", needs: [A, mod("directory")], description: "Units, addresses, and occupancy." },
  // Spaces sit with the units they are assigned to (docs/spec-spaces.md, "Pages").
  { id: "spaces-admin", app: "homes", kind: "operate", section: "people", label: "Spaces", icon: "square-parking", path: "/admin/spaces", needs: [A, mod("spaces")], description: "Parking, storage and other spaces, who holds them, and their maps." },
  // Building access (docs/spec-connections.md, "Pages"): door activity from the
  // community's door-access system. The add-on is the server's check (402); the
  // page says so and links to Setup › Connections.
  { id: "security-admin", app: "homes", kind: "operate", section: "people", label: "Building access", icon: "door-open", path: "/security", needs: [A, mod("security")], description: "Door activity, people and doors from your door-access system. Every view is logged." },
  { id: "vendors-admin", app: "homes", kind: "operate", section: "people", label: "Vendors & management", icon: "contact", path: "/admin/vendors", needs: [A, mod("vendors")], description: "Service providers and property-manager access." },

  // Board: how the board governs, in the open. `routes` keeps the retired
  // Records root (/admin/reporting) under the same admin-only gate it had.
  { id: "board-hub", app: "community", kind: "operate", label: "Board", icon: "landmark", path: "/board", needs: [A], routes: ["/admin/reporting"], match: ["/admin/boardroom", "/board", "/admin/responsibilities", "/rules", "/governing", "/admin/activity", "/admin/ledger", "/admin/reporting"] },
  // The Board Room plans the WHOLE association with the assistant. Every board
  // seat, not only admins: `money:read` is held by admins and every seat, the
  // same people `/api/ai/director/*` admits (admin or active board member). The
  // hub above stays admin-only; a seat reaches this from its own dock's Board group.
  { id: "boardroom", app: "community", kind: "operate", section: "board-hub", label: "Board Room", icon: "gavel", path: "/admin/boardroom", needs: [cap("money:read")], description: "Have the assistant brief the board and draft a plan you approve step by step." },
  { id: "board-roster", app: "community", kind: "operate", section: "board-hub", label: "Roster", icon: "award", path: "/board", needs: [A, mod("board")], description: "Board roster and current terms." },
  // The responsibilities register (plan §3.4). Two entries on one path, because
  // needs are ANDed and it has two doors: `responsibilities:read` (admins hold
  // every capability, and so does every board seat) and the manager's area
  // grant. `entriesForPath` treats entries that tie on a path as any-of for the
  // gate, which is how Documents and Projects already do it. Writes are the
  // editors' (admin or the grant). A pill here; a slot of its own in a board
  // seat's member dock.
  { id: "responsibilities-register", app: "community", kind: "operate", section: "board-hub", label: "Responsibilities", icon: "list-checks", path: "/admin/responsibilities", needs: [cap("responsibilities:read"), mod("responsibilities")], description: "Who handles what, and the register behind it." },
  { id: "rules-admin", app: "community", kind: "operate", section: "board-hub", label: "Rules", icon: "scale", path: "/rules", needs: [A, mod("rules")], description: "By-laws, CC&Rs, and searchable governance." },
  { id: "governing-admin", app: "community", kind: "operate", section: "board-hub", label: "Governing Documents", icon: "scroll-text", path: "/governing", needs: [A, mod("governing")], description: "The recorded declaration, by-laws and amendments, word for word." },
  { id: "activity", app: "today", kind: "operate", section: "board-hub", label: "Activity", icon: "activity", path: "/admin/activity", needs: [A], description: "Resident page views, downloads, and logins." },
  // No module gate: a community's permanent record of itself is not optional.
  // §3.2 lists it under Money, but Money hides when payments and expenses are
  // both off, and the ledger must not hide with them.
  { id: "ledger-admin", app: "community", kind: "operate", section: "board-hub", label: "Ledger", icon: "history", path: "/admin/ledger", needs: [A], description: "The permanent record of what happened to your community." },

  // ── Setup: the workspace a community is built in (§3.1) ────────────────────
  // While setting up it is the whole dock (its areas as slots, the checklist
  // first). Once running it is one entry, `settings` (SETUP_HUB), with these as
  // its pills, reached from the switcher and Search rather than the dock.
  // Settings keeps a real landing page (the map of every settings screen).
  { id: "settings", app: "setup", kind: "setup", label: "Setup", icon: "settings", path: "/admin/settings", needs: [A], match: ["/admin/settings", "/admin/users", "/admin/teams", "/admin/ai-spend"] },
  // The checklist: `/{slug}` renders it for an admin while setting up.
  { id: "setup-home", app: "setup", kind: "setup", label: "Checklist", icon: "list-todo", path: "/", needs: [A], match: ["__root__"], description: "What is left before the community goes live." },
  { id: "organization", app: "setup", group: "community", kind: "setup", section: "settings", label: "Organization", icon: "building-2", path: "/admin/settings/organization", needs: [A], description: "Identity, branding, and SEO." },
  // A setup step page (SetupSitePage): logo and description, then the designer and the address,
  // so it stays lit on those two pages.
  { id: "domains", app: "setup", group: "community", kind: "setup", section: "settings", label: "Public site", icon: "globe", path: "/admin/settings/public-site", match: ["/admin/settings/public-site", "/admin/settings/domains", "/admin/settings/site"], needs: [A], description: "Logo, description, landing page and web address." },
  // Building, Members & invitations and Board & terms are setting-up steps: their pages live in
  // Homes and Community, so once the community runs they leave Setup's pills (`setupOnly`).
  // Each is a setup step page of its own (Setup/StepFrame.vue): only what the step asks for, and
  // the way on to the next, so setting up never lands on a management page.
  // The unit structure, defined once: units from the homes import, a floor pattern or a pasted list.
  { id: "unit-structure", app: "setup", group: "people", kind: "setup", setupOnly: true, section: "settings", label: "Building", icon: "building", path: "/admin/settings/building", needs: [A, mod("directory")], description: "Floors and unit numbers, from a pattern or pasted rows." },
  { id: "member-import", app: "setup", group: "people", kind: "setup", setupOnly: true, section: "settings", label: "Members & invitations", icon: "user-plus", path: "/admin/settings/members", needs: [A, mod("directory")], description: "Import residents from pasted rows or a CSV and invite them." },
  { id: "board-terms", app: "setup", group: "people", kind: "setup", setupOnly: true, section: "settings", label: "Board & terms", icon: "award", path: "/admin/settings/board", needs: [A, mod("board")], description: "Who sits on the board, and until when." },
  // Directory is "Members, units, and teams" (Settings → Modules), and the
  // route was always gated on it; the pill says so too.
  { id: "teams", app: "setup", group: "people", kind: "setup", section: "settings", label: "Teams", icon: "users", path: "/admin/teams", needs: [A, mod("directory")], description: "Committees and working groups." },
  { id: "users", app: "setup", group: "people", kind: "setup", section: "settings", label: "Users & roles", icon: "user-cog", path: "/admin/users", needs: [A], description: "Login accounts and who may do what." },
  // A setup step page (SetupPaymentsPage). `mod("payments")` hides the pill at Records and, the
  // path having no query now, gates the route too (moduleGatedPrefixes).
  { id: "payment-setup", app: "setup", group: "money", kind: "setup", section: "settings", label: "Payment setup", icon: "landmark", path: "/admin/settings/payments", needs: [A, mod("payments")], description: "Connect payouts so residents can pay online." },
  { id: "ways-to-pay", app: "setup", group: "money", kind: "setup", section: "settings", label: "Ways to pay", icon: "hand-coins", path: "/admin/settings/ways-to-pay", needs: [A, mod("payments")], description: "How members can pay, and where the money is sent." },
  // The first dues schedule, a setup step page (SetupDuesPage); once running, dues live in Payments' Recurring tab.
  { id: "dues-setup", app: "setup", group: "money", kind: "setup", setupOnly: true, section: "settings", label: "Dues", icon: "repeat", path: "/admin/settings/dues", needs: [A, mod("payments")], description: "What each home pays, how often, and to which fund." },
  // Funds (docs/spec-funds.md §6, Q8): admins open and close funds and publish assessments.
  { id: "funds", app: "setup", group: "money", kind: "setup", section: "settings", label: "Funds", icon: "piggy-bank", path: "/admin/settings/funds", needs: [A, mod("funds")], description: "Operating, reserves and special assessments, and the money moved between them." },
  // Bank accounts (docs/spec-bank-accounts.md §6): admins connect a bank and map each account to a fund.
  { id: "bank", app: "setup", group: "money", kind: "setup", section: "settings", label: "Bank accounts", icon: "landmark", path: "/admin/settings/bank", needs: [A, mod("bank_feed")], description: "Connect your bank and say which fund each account holds." },
  // QuickBooks (docs/spec-quickbooks.md §6): admins connect, map funds and disconnect; the Track `quickbooks` module gates it.
  { id: "quickbooks", app: "setup", group: "money", kind: "setup", section: "settings", label: "QuickBooks", icon: "book-open-check", path: "/admin/settings/quickbooks", needs: [A, mod("quickbooks")], description: "Copy invoices and payments from QuickBooks, match customers and map funds." },
  { id: "billing", app: "setup", group: "money", kind: "setup", section: "settings", label: "Billing", icon: "credit-card", path: "/admin/settings/organization?tab=subscription", needs: [A], description: "Your plan and invoices." },
  { id: "features", app: "setup", group: "features", kind: "setup", section: "settings", label: "Features", icon: "toggle-right", path: "/admin/settings/features", needs: [A], description: "Turn optional apps on or off." },
  { id: "ai-spend", app: "setup", group: "features", kind: "setup", section: "settings", label: "AI spend", icon: "sparkles", path: "/admin/ai-spend", needs: [A, mod("ai")], description: "How the assistant and AI features use the credit wallet." },
  // Door-access and camera systems (docs/spec-connections.md, "Pages"): admins only.
  { id: "connections", app: "setup", group: "features", kind: "setup", section: "settings", label: "Connections", icon: "plug", path: "/admin/settings/connections", needs: [A], description: "Your door-access and camera systems, and who looked at what." },
  // The community's phone number, its menu and voicemails (docs/spec-phone-line.md §14.1). The add-on is the server's check.
  { id: "phone", app: "setup", group: "features", kind: "setup", section: "settings", label: "Phone line", icon: "phone", path: "/admin/phone", needs: [A], description: "Your community's number, its menu and voicemails." },
  { id: "data", app: "setup", group: "features", kind: "setup", section: "settings", label: "Data", icon: "database", path: "/admin/settings/data", needs: [A], description: "Export your community's records." },

  // ── Member apps ────────────────────────────────────────────────────────────
  { id: "home", app: "today", kind: "operate", label: "Home", icon: "home", path: "/", needs: [], match: ["__root__"] },
  // A deck opens in the viewer at /presentations/:id, from its meeting.
  { id: "meetings", app: "community", kind: "operate", label: "Meetings", icon: "calendar-days", path: "/meetings", needs: [mod("meetings")], routes: ["/presentations"] },
  { id: "documents", app: "community", kind: "operate", label: "Documents", icon: "file-text", path: "/documents", needs: [mod("documents")] },
  { id: "rules", app: "community", kind: "operate", label: "Rules", icon: "scale", path: "/rules", needs: [mod("rules")] },
  // The recorded declaration, by-laws and amendments — not house Rules.
  { id: "governing", app: "community", kind: "operate", label: "Governing Documents", icon: "scroll-text", path: "/governing", needs: [mod("governing")] },
  { id: "board", app: "community", kind: "operate", label: "Board roster", icon: "award", path: "/board", needs: [mod("board"), { orgFlag: "show_board" }] },
  // The published register: who handles what, today. The board decides when it
  // is published (the page says so until then), so the entry needs only the module.
  { id: "responsibilities", app: "community", kind: "operate", label: "Who handles what", icon: "hand-helping", path: "/responsibilities", needs: [mod("responsibilities")] },
  // Ungated (Pillar B): an owner sees what their board decided without asking.
  { id: "ledger", app: "community", kind: "operate", label: "Ledger", icon: "history", path: "/ledger", needs: [{ any: [mod(FINANCE_FEATURES), cap("money:read")] }] },
  { id: "pay", app: "money", group: "coming-in", kind: "operate", label: "Payments", icon: "credit-card", path: "/payments", needs: [mod("payments")], description: "Your dues, charges and receipts." },
  // Where the money went, by category and month (docs/spec-finance-dashboard.md §1). The route answers 403 when the community turns it off; the row hides with the switch. Without Expenses (the Records level) the page reads months the board typed, so owners have it once one is (§6.3).
  { id: "finances", app: "money", group: "books", kind: "operate", label: "Finances", icon: "chart-no-axes-column", path: "/finances", needs: [{ any: [mod(["expenses", "financial_reports"])] }, { any: [cap("money:read"), { booksGrant: true }, { all: [{ residency: "owner" }, { orgFlag: "owners_see_finances" }, { any: [mod("expenses"), { orgFlag: "month_totals_on" }] }] }] }], description: "Where the money came from and where it went." },
  // What the board posted for owners, by fiscal year (docs/spec-finance-levels.md §6).
  { id: "financials", app: "money", group: "books", kind: "operate", label: "Posted reports", icon: "file-chart-column", path: "/financials", needs: [mod("financial_reports")], description: "Budgets, statements and audits your board has posted." },
  // What the board is waiting on (docs/spec-money-approvals.md). Every board seat.
  { id: "money-approvals", app: "money", group: "going-out", kind: "operate", label: "Approvals", icon: "stamp", path: "/approvals", needs: [cap("money:read"), { any: [mod(["payments", "expenses"])] }] },
  { id: "my-requests", app: "work", kind: "operate", label: "Requests", icon: "clipboard-list", path: "/requests", needs: [mod("requests")] },
  { id: "projects", app: "work", kind: "operate", label: "Projects", icon: "kanban-square", path: "/projects", needs: [mod("projects")] },
  { id: "polls", app: "community", kind: "operate", label: "Decisions", icon: "vote", path: "/polls", needs: [mod("polls")] },
  { id: "ideas", app: "community", kind: "operate", label: "Ideas", icon: "lightbulb", path: "/ideas", needs: [mod("ideas")] },
  // The community's own pages (docs/spec-pages.md, "Nav"; Decided 5): the list,
  // and each page under /p/<page>. The module alone opens them: the page route
  // decides who sees a page (a page they may not open is a 404), and the dock
  // offers this entry only when the viewer has a page listed (useNavContext).
  // Each pinned page gets its own entry after the registry's (page-entries.ts);
  // `match` keeps the trailing slash so /payments and /polls never match "/p".
  { id: "pages", app: "community", kind: "operate", label: "Pages", icon: "layout-template", path: "/pages", routes: ["/p"], match: ["/pages", "/p/"], needs: [mod("pages")], description: "The community's own pages." },
  { id: "vendors", app: "homes", kind: "operate", label: "Vendors", icon: "contact", path: "/vendors", needs: [mod("vendors")] },
  // A resident's own spaces (docs/spec-spaces.md): only someone with a home has any.
  { id: "spaces", app: "homes", kind: "operate", label: "Spaces", icon: "square-parking", path: "/spaces", needs: [mod("spaces"), { residency: "any" }] },

  // ── Manager areas: one entry per area that has a page ─────────────────────
  // Violations are worked on the inquiries page: the violation requests, and "New violation".
  { id: "inquiries", app: "work", kind: "operate", label: "Inquiries", icon: "mailbox", path: "/manage/inquiries", needs: [area(["inquiries", "violations"])] },
  { id: "directory", app: "homes", kind: "operate", label: "Directory", icon: "users", path: "/manage/directory", needs: [area("directory")] },
  // The admin's Spaces page for whoever works the `spaces` area (docs/spec-spaces.md, Decided 6).
  // A helper's takes the place of the resident Spaces (one "Spaces" slot); their own spaces stay a link away on Home.
  { id: "spaces-mgr", app: "homes", kind: "operate", label: "Spaces", icon: "square-parking", path: "/manage/spaces", needs: [area("spaces"), mod("spaces")], replaces: "spaces" },
  // A board seat runs spaces too (docs/spec-spaces.md, "Who may do what": admin, a board
  // seat, or the area). money:read is every board seat's capability, as for the Board
  // Room. The same run page as a helper's; it takes the resident Spaces' slot.
  { id: "spaces-board", app: "homes", kind: "operate", label: "Spaces", icon: "square-parking", path: "/manage/spaces", needs: [cap("money:read"), mod("spaces")] },
  // Building access (docs/spec-connections.md, "Who sees what"; Decided 3):
  // admins and whoever works the `security` area, never a board seat alone.
  // `security` is a helper's (the member dock); `security-mgr` is the same page
  // in a manager's layout.
  { id: "security", app: "homes", kind: "operate", label: "Building access", icon: "door-open", path: "/security", needs: [area("security"), mod("security")] },
  { id: "security-mgr", app: "homes", kind: "operate", label: "Building access", icon: "door-open", path: "/manage/security", needs: [area("security"), mod("security")] },
  // The server (isChangeReviewer) lets a manager or helper with Directory review changes.
  { id: "approvals", app: "work", kind: "operate", label: "Approvals", icon: "clipboard-check", path: "/admin/approvals", needs: [area("directory")] },
  { id: "communications", app: "community", kind: "operate", label: "Communications", icon: "mail", path: "/manage/communications", needs: [area("communications")] },
  { id: "documents-mgr", app: "community", kind: "operate", label: "Documents", icon: "file-text", path: "/documents", needs: [area("documents"), mod("documents")] },
  // The same page for a manager the admin granted Invoices and payments (`billing`,
  // docs/spec-receivables.md §3, §6). The server decides record, close and reverse again.
  { id: "receivables", app: "money", group: "coming-in", kind: "operate", label: "Receivables", icon: "hand-coins", path: "/manage/receivables", routes: ["/admin/payouts"], needs: [area("billing"), mod("receivables")] },
  // The status, run log and customer matching for a manager with `billing` (docs/spec-quickbooks.md §3, §6); connecting and fund mapping stay the admin's.
  { id: "quickbooks-mgr", app: "money", group: "books", kind: "operate", label: "QuickBooks", icon: "book-open-check", path: "/manage/quickbooks", needs: [area(["billing", "quickbooks"]), mod("quickbooks")] },
  { id: "transfers-mgr", app: "money", group: "books", kind: "operate", label: "Transfers", icon: "arrow-left-right", path: "/manage/transfers", needs: [area("billing"), mod("funds")] },
  { id: "ways-to-pay-mgr", app: "money", group: "books", kind: "operate", label: "Ways to pay", icon: "hand-coins", path: "/manage/ways-to-pay", needs: [area("billing"), mod("payments")] },
  // The reports workspace for whoever holds the Documents grant: the same page as the Money hub's Reports pill.
  // The bookkeeper grant posts reports too (docs/spec-payments-desk.md §20.5, D-51).
  { id: "financial-reports-mgr", app: "money", group: "books", kind: "operate", label: "Reports", icon: "file-chart-column", path: "/admin/financial-reports", needs: [area(["documents", "bookkeeper"]), mod("financial_reports")] },
  { id: "past-years-mgr", app: "money", group: "books", kind: "operate", label: "Past Years", icon: "history", path: "/admin/past-years", needs: [{ any: [area("bookkeeper"), { pastManager: true }] }, mod(["payments", "funds"])] },
  // A past books helper's door (PB.11): an active member given time-limited
  // access. Offered in the member layout (MEMBER_HELPER_ENTRIES), never twice
  // beside a board seat's own Past Years pill.
  { id: "past-years-helper", app: "money", group: "books", kind: "operate", label: "Past Years", icon: "history", path: "/admin/past-years", needs: [{ pastHelper: true }, mod(["payments", "funds"])] },
  // An outside firm's monthly bookkeeper's pack (§20.4): the `bookkeeper` grant's own page.
  { id: "bookkeeping", app: "money", group: "books", kind: "operate", label: "Bookkeeping", icon: "file-spreadsheet", path: "/manage/bookkeeping", needs: [area("bookkeeper"), mod(["payments", "receivables"])] },
  { id: "feedback", app: "community", kind: "operate", label: "Decisions", icon: "vote", path: "/polls", needs: [area("feedback"), mod("polls")], routes: ["/manage/polls"] },
  // The same board page as a member's Ideas: its run controls show from the routes' `viewer` and `can`.
  { id: "ideas-mgr", app: "community", kind: "operate", label: "Ideas", icon: "lightbulb", path: "/ideas", needs: [area("feedback"), mod("ideas")] },
  // The admin's Pages for whoever works the `pages` area (docs/spec-pages.md, Decided 3).
  { id: "pages-mgr", app: "community", kind: "operate", label: "Pages", icon: "layout-template", path: "/manage/pages", needs: [area("pages"), mod("pages")] },
  // The meetings page for whoever works the area; a helper's takes the resident Meetings' place.
  { id: "meetings-mgr", app: "community", kind: "operate", label: "Meetings", icon: "calendar-days", path: "/manage/meetings", needs: [area("meetings"), mod("meetings")], routes: ["/manage/presentations"], replaces: "meetings" },
  { id: "projects-mgr", app: "work", kind: "operate", label: "Projects", icon: "kanban-square", path: "/admin/projects", needs: [area("projects"), mod("projects")], replaces: "projects" },
  { id: "responsibilities-mgr", app: "community", kind: "operate", label: "Responsibilities", icon: "list-checks", path: "/admin/responsibilities", needs: [area("responsibilities"), mod("responsibilities")] },
  { id: "activity-mgr", app: "today", kind: "operate", label: "Activity", icon: "activity", path: "/admin/activity", needs: [area("activity")] },
  // The tasks assigned to me (Home's "Needs you" lists the first few). Anyone
  // who works an area holds tasks: a helper, a committee member, a manager.
  { id: "tasks", app: "work", kind: "operate", label: "Tasks", icon: "circle-check-big", path: "/tasks", needs: [area("any")], description: "The tasks assigned to you, overdue first." },
];

/** A group's heading and list show only when its `need` holds. */
export interface NavGroup {
  id: string;
  label: string;
  need?: NavNeed;
}

export interface NavApp {
  id: NavAppId;
  label: string;
  /** lucide name, without the i-lucide- prefix. */
  icon: string;
  /** Rail foot, not the main list (Setup). */
  foot?: true;
  groups: readonly NavGroup[];
}

/**
 * The apps of the calm shell, in rail order (docs/spec-calm-shell.md §2c).
 * Community lists its five pages with no groups (Money and Setup still group).
 */
export const NAV_APPS: readonly NavApp[] = [
  { id: "today", label: "Today", icon: "sun", groups: [] },
  { id: "work", label: "Work", icon: "briefcase", groups: [] },
  {
    id: "money",
    label: "Money",
    icon: "wallet",
    groups: [
      { id: "coming-in", label: "Coming in" },
      { id: "going-out", label: "Going out" },
      { id: "books", label: "Books" },
    ],
  },
  {
    id: "community",
    label: "Community",
    icon: "users-round",
    // No group headings: Meetings, Decisions, Email, Library, Board, then Pages (plan-community-simple §2).
    groups: [],
  },
  { id: "messages", label: "Messages", icon: "messages-square", groups: [] },
  { id: "homes", label: "Homes", icon: "house", groups: [] },
  {
    id: "setup",
    label: "Setup",
    icon: "settings",
    foot: true,
    groups: [
      { id: "community", label: "Community" },
      { id: "people", label: "People" },
      { id: "money", label: "Money" },
      { id: "features", label: "Features and services" },
    ],
  },
];

const APP_BY_ID: ReadonlyMap<NavAppId, NavApp> = new Map(NAV_APPS.map((a) => [a.id, a]));

export function navApp(id: NavAppId): NavApp {
  return APP_BY_ID.get(id)!;
}

/**
 * Which apps each layout's rail offers, in order (the five-app layouts per role).
 * An app with no page this person may open is left out when resolved
 * (`appsFor`). Setup is admin only: its entries all need admin.
 */
export const APP_LAYOUTS = {
  admin: ["today", "work", "money", "community", "messages", "homes", "setup"],
  /** While setting up, the checklist and Setup's areas are the whole product. */
  setup: ["setup"],
  manager: ["today", "work", "money", "community", "messages", "homes"],
  member: ["today", "work", "money", "community", "messages", "homes"],
} as const satisfies Record<string, readonly NavAppId[]>;

export type NavLayoutId = keyof typeof APP_LAYOUTS;

/** Routes with a module gate and no nav entry. */
export const ROUTE_ONLY_GATES: readonly { path: string; module: string }[] = [
  // Finances also opens without Expenses (months the board typed); a vendor's page never does.
  { path: "/finances/vendors", module: "expenses" },
];

/**
 * Pages under app/pages/[slug] that are no destination of their own, so no
 * entry covers them (tests/shared/nav-hubs.test.ts walks the pages and holds
 * every other route to an entry). Each one's own middleware gates it.
 */
export const ROUTE_ONLY_PAGES: readonly { path: string; why: string }[] = [
  { path: "/admin", why: "redirects to the org root" },
  { path: "/admin/announcements", why: "retired; redirects to Communications" },
  { path: "/announcements", why: "retired, redirects to the building feed; below it, an email's public web view" },
  { path: "/admin/site-preview", why: "the site builder's preview iframe" },
  { path: "/accept-invite", why: "an invitation link's landing" },
  { path: "/request-join", why: "a visitor asking to join" },
  { path: "/signup", why: "a visitor creating an account" },
  { path: "/profile", why: "the signed-in person's own profile, from the avatar menu" },
  { path: "/support", why: "redirects a support link to /support/:id" },
  { path: "/voicemail", why: "a voicemail for the signed-in person, opened from the bell and the email (docs/spec-phone-line.md §14.1)" },
];

/**
 * What each layout offers its apps; `needs` decide what of it shows. The admin
 * layouts name hubs, whose pills are the pages. The manager list's order is
 * also the landing priority of `/manage` for a non-manager with a grant.
 */
export const LAYOUT_PAGES = {
  /** A running community's admin; the queue joins when the manager hat is on. */
  // `inbox` is no hub: it is Messages' one page, listed as itself.
  admin: ["dashboard", "requests", "payments", "community", "inbox", "people", "board-hub", "settings"],
  /** While setting up: the checklist, then Setup's areas, in the order of its pills. */
  setup: ["setup-home", "organization", "domains", "unit-structure", "member-import", "board-terms", "teams", "users", "payment-setup", "ways-to-pay", "dues-setup", "funds", "bank", "quickbooks", "billing", "features", "ai-spend", "connections", "phone", "data"],
  // The five Community pages stand for the manage entries (communications, documents-mgr, meetings-mgr,
  // feedback, ideas-mgr, responsibilities-mgr): a tab shows when any of its entries meets (`tabsOf`).
  manager: ["queue", "inquiries", "approvals", "projects-mgr", "page-meetings", "page-decisions", "page-email", "page-library", "page-board", "financial-reports-mgr", "past-years-mgr", "bookkeeping", "receivables", "quickbooks-mgr", "ways-to-pay-mgr", "transfers-mgr", "pages-mgr", "directory", "spaces-mgr", "security-mgr", "activity-mgr", "tasks", "inbox"],
    member: ["home", "my-requests", "projects", "pay", "finances", "financials", "payments", "money-approvals", "page-meetings", "page-decisions", "page-email", "page-library", "page-board", "pages", "spaces", "spaces-board", "vendors", "inbox"],
} as const satisfies Record<NavLayoutId, readonly string[]>;

/** The two layouts an admin gets, one per community state. */
export const ADMIN_LAYOUTS: readonly NavLayoutId[] = ["admin", "setup"];
export const isAdminLayout = (id: NavLayoutId): boolean => ADMIN_LAYOUTS.includes(id);

/** The Setup workspace's entry: its pills are every Setup page. */
export const SETUP_HUB = "settings";

/** A community is setting up until Go live stamps `launched_at` (core/shared/home/setup-progress.ts). */
export type CommunityState = "setting_up" | "running";

/**
 * What a helper or committee member adds to the member layout
 * (docs/spec-delegation.md): the manage entry for each helper area whose
 * page is not already a resident's, and their Tasks. Documents and Polls are: those
 * pages show their manage controls from the server's `viewer`. Kept out of
 * LAYOUT_PAGES.member so residents' page order does not count them.
 */
export const MEMBER_HELPER_ENTRIES = ["inquiries", "directory", "approvals", "projects-mgr", "pages-mgr", "spaces-mgr", "security", "tasks", "past-years-helper", "past-years-mgr"] as const;

/**
 * Entries that show a page another visible entry already offers, so the dock
 * holds one slot per destination: money approvals beside the Money hub whose Approvals pill is
 * the same page.
 */
const SHADOWED_BY: Readonly<Record<string, readonly string[]>> = {
  "money-approvals": ["payments"],
  // One Spaces slot: a board seat's run page over their own spaces, and over a
  // helper's run page when they are both (the same page).
  spaces: ["spaces-board", "spaces-mgr"],
  "spaces-board": ["spaces-mgr"],
};

/** Community's pages in order; Pages (when the feature is on) follows them. */
export const COMMUNITY_PAGES = ["page-meetings", "page-decisions", "page-email", "page-library", "page-board"] as const;

/** Hubs that keep a landing page of their own instead of opening on a pill. */
const HUB_HOME_OVERRIDE: Readonly<Record<string, string>> = { dashboard: "/", settings: "/admin/settings", "board-hub": "/board" };

/** What one person can do in the community being viewed. */
export interface NavContext {
  admin: boolean;
  capabilities: readonly Capability[];
  canWork: (area: AreaKey) => boolean;
  residency: "owner" | "tenant" | "none";
  isEnabled: (module: string) => boolean;
  orgFlag: (flag: string) => boolean;
  /**
   * A tenant's: ever charged here. Null (or absent) while unknown. Dock only:
   * the Payments route stays open (a charge's email links to it).
   */
  billed?: boolean | null;
  /**
   * Does the pages list hold a page this person may open (the role context's
   * `pages.listed`)? The `pages` entry shows only then. Null (or absent)
   * while unknown, so it never shows and then leaves.
   */
  pagesListed?: boolean | null;
  /**
   * The person's pinned pages as entries (page-entries.ts), already filtered
   * by the server. The member layout appends them after its own entries.
   */
  pinnedPages?: readonly NavEntry[];
  /**
   * May this person use Messages here: an admin, a board seat, or a member of
   * at least one channel (the header's old `showChat`). Absent reads as no;
   * the `chat` need still admits an admin.
   */
  chat?: boolean | null;
  /** A past books helper grant holds now (role context `pastHelper`). Absent reads as no. */
  pastHelper?: boolean | null;
  /** A property manager here, with the board's past helpers switch on. Absent reads as no. */
  pastManager?: boolean | null;
  /** The person holds a right over the books here (role context `booksGrant`). Absent reads as no. */
  booksGrant?: boolean | null;
}

/**
 * A tenant pays the HOA only when billed for something (a fine, a fee); the
 * owner pays the dues. So a tenant's dock offers Payments only once they have
 * a charge: not while unknown, so it never shows and then leaves.
 */
const dockHides = (id: string, ctx: NavContext): boolean =>
  (id === "pay" && !ctx.admin && ctx.residency === "tenant" && ctx.billed !== true) ||
  // The pages list only once it lists something for this person.
  (id === "pages" && ctx.pagesListed !== true);

const BY_ID: ReadonlyMap<string, NavEntry> = new Map(NAV_ENTRIES.map((e) => [e.id, e]));

export function navEntry(id: string): NavEntry | undefined {
  return BY_ID.get(id);
}

/** The pills under a hub, in registry order. */
export function pillsOf(hubId: string): NavEntry[] {
  return NAV_ENTRIES.filter((e) => e.section === hubId);
}

export function isHub(id: string): boolean {
  return NAV_ENTRIES.some((e) => e.section === id);
}

/** Does one need hold? */
export function holds(need: NavNeed, ctx: NavContext): boolean {
  if ("admin" in need) return ctx.admin;
  if ("capability" in need) return ctx.admin || ctx.capabilities.includes(need.capability);
  if ("area" in need) {
    if (need.area === "any") return ctx.admin || anyAreaWorkable(ctx);
    const keys: readonly AreaKey[] = typeof need.area === "string" ? [need.area] : need.area;
    return ctx.admin || keys.some((k) => ctx.canWork(k));
  }
  if ("residency" in need) {
    return need.residency === "any" ? ctx.residency !== "none" : ctx.residency === need.residency;
  }
  if ("module" in need) {
    const keys = typeof need.module === "string" ? [need.module] : need.module;
    return keys.some((k) => ctx.isEnabled(k));
  }
  if ("any" in need) return need.any.some((n) => holds(n, ctx));
  if ("all" in need) return need.all.every((n) => holds(n, ctx));
  if ("chat" in need) return ctx.admin || ctx.chat === true;
  if ("pastHelper" in need) return ctx.pastHelper === true;
  if ("pastManager" in need) return ctx.pastManager === true;
  if ("booksGrant" in need) return ctx.booksGrant === true;
  return ctx.orgFlag(need.orgFlag);
}

function anyAreaWorkable(ctx: NavContext): boolean {
  return AREA_KEYS.some((k) => ctx.canWork(k));
}

/** Every need holds. A hub additionally needs one visible pill. */
export function meets(entry: NavEntry, ctx: NavContext): boolean {
  // A Community page shows when any of its tabs is open to the viewer.
  if (entry.tabHub) return tabsOf(entry.tabHub, ctx).length > 0;
  if (!entry.needs.every((n) => holds(n, ctx))) return false;
  if (isHub(entry.id)) return pillsOf(entry.id).some((p) => meets(p, ctx));
  return true;
}

/** The access needs only — module toggles are module.global's job. */
export function meetsAccess(entry: NavEntry, ctx: NavContext): boolean {
  return entry.needs.every((n) => "module" in n || holds(n, ctx));
}

export function visiblePills(hubId: string, ctx: NavContext): NavEntry[] {
  return pillsOf(hubId).filter((p) => meets(p, ctx));
}

// ── Tabs of a hub page (docs/plan-community-simple.md §3, spec-community-simple §4) ─────────
// A hub PAGE (Meetings, Decisions, …) is one route per layout; its tabs are today's pills. A tab
// is not a new gate: it is made FROM existing entries and shows when any of them meets the
// viewer, so `nav-gate`, `module.global`, Spotlight and the rail keep reading NAV_ENTRIES for
// access. This table only says which entries are which tab, in what order, under what name.

export type NavTabHub = "meetings" | "decisions" | "email" | "library" | "board";

export interface NavTab {
  hub: NavTabHub;
  /** The `?tab=` value. Stable: it is in shared links. */
  key: string;
  /** The tab's plain name. */
  label: string;
  /** Position inside the hub; the first visible tab is the default. */
  order: number;
  /** Entries the tab is made from; it shows when any one meets the viewer (all three layouts' twins listed). */
  entries: readonly string[];
}

export const NAV_TABS: readonly NavTab[] = [
  { hub: "meetings", key: "upcoming", label: "Upcoming", order: 1, entries: ["meetings-admin", "meetings-mgr", "meetings"] },
  { hub: "meetings", key: "past", label: "Past and minutes", order: 2, entries: ["meetings-admin", "meetings-mgr", "meetings"] },
  // Spec §7.1: decks are for whoever runs meetings; a member has no entry here.
  { hub: "meetings", key: "presentations", label: "Presentations", order: 3, entries: ["meetings-admin", "meetings-mgr"] },
  { hub: "decisions", key: "ideas", label: "Ideas", order: 1, entries: ["ideas-admin", "ideas-mgr", "ideas"] },
  { hub: "decisions", key: "open", label: "Open votes", order: 2, entries: ["polls-admin", "feedback", "polls"] },
  { hub: "decisions", key: "closed", label: "Closed", order: 3, entries: ["polls-admin", "feedback", "polls"] },
  { hub: "email", key: "email", label: "Email", order: 1, entries: ["email", "communications"] },
  { hub: "library", key: "documents", label: "Documents", order: 1, entries: ["documents-admin", "documents-mgr", "documents"] },
  { hub: "library", key: "governing", label: "Governing documents", order: 2, entries: ["governing-admin", "governing"] },
  { hub: "library", key: "rules", label: "House rules", order: 3, entries: ["rules-admin", "rules"] },
  // Spec §7.4: Files stays admin only.
  { hub: "library", key: "files", label: "Files", order: 4, entries: ["storage"] },
  { hub: "board", key: "roster", label: "Roster", order: 1, entries: ["board-roster", "board"] },
  { hub: "board", key: "handles", label: "Who handles what", order: 2, entries: ["responsibilities-register", "responsibilities-mgr", "responsibilities"] },
  { hub: "board", key: "ledger", label: "Ledger", order: 3, entries: ["ledger-admin", "ledger"] },
];

/** The tabs of a hub the viewer may open, in order. A tab shows when any of its entries meets. */
export function tabsOf(hub: NavTabHub, ctx: NavContext): NavTab[] {
  return NAV_TABS.filter((t) => t.hub === hub)
    .filter((t) => t.entries.some((id) => { const e = BY_ID.get(id); return !!e && meets(e, ctx); }))
    .sort((a, b) => a.order - b.order);
}

/**
 * The entry a tab opens through for this viewer: the first of its entries that meets (the admin's,
 * then the manager's, then the member's), so the page lands on the route their layout uses.
 */
function tabEntry(tab: NavTab, ctx: NavContext): NavEntry | undefined {
  for (const id of tab.entries) {
    const e = BY_ID.get(id);
    if (e && meets(e, ctx)) return e;
  }
  return undefined;
}

/** Where a Community page opens: its first tab's route for this viewer. Null when no tab is open. */
export function pageHome(hub: NavTabHub, ctx: NavContext): string | null {
  const first = tabsOf(hub, ctx)[0];
  // Decisions is one route for everyone (Ideas is its first tab, not a page of its own).
  if (first && hub === "decisions") return "/polls";
  return first ? (tabEntry(first, ctx)?.path.split("?")[0] ?? null) : null;
}

/**
 * Every tab of a Community page the viewer may open, as a destination of its own ("Board › Ledger"
 * in Search). A tab is `?tab=<key>` on the page's route; the first tab keeps a clean URL.
 */
export function tabDestinations(pageId: string, ctx: NavContext): { key: string; label: string; path: string }[] {
  const page = BY_ID.get(pageId);
  if (!page?.tabHub) return [];
  const home = pageHome(page.tabHub, ctx);
  if (!home) return [];
  return tabsOf(page.tabHub, ctx).map((t, i) => ({ key: t.key, label: t.label, path: i === 0 ? home : `${home}?tab=${t.key}` }));
}

/** A page stands for its tabs: the entry with the route it opens on for this viewer. */
const resolved = (entry: NavEntry, ctx: NavContext): NavEntry =>
  isHub(entry.id) ? { ...entry, path: hubHome(entry.id, ctx) ?? entry.path }
  : entry.tabHub ? { ...entry, path: pageHome(entry.tabHub, ctx) ?? entry.path }
  : entry;

/** Where a hub opens: its override, else its first visible pill. Null when none shows. */
export function hubHome(hubId: string, ctx: NavContext): string | null {
  const override = HUB_HOME_OVERRIDE[hubId];
  if (override) return override;
  return visiblePills(hubId, ctx)[0]?.path ?? null;
}

export interface LayoutInput {
  admin: boolean;
  /** At least one area this person can work (admin aside). */
  anyArea: boolean;
  /**
   * Every area they can work is held as a helper or committee member
   * (RoleContext `helps`), none through a manager grant.
   */
  helperOnly?: boolean;
  previewing: boolean;
  /** The community's state. Unknown reads as running: today's layout, never a lockout. */
  state?: CommunityState | null;
}

/**
 * Which layout a person gets. Identity and the community's state only: never
 * grants a need. An admin gets Setup while the community is setting up and the
 * six hubs once it runs; members and managers are unaffected by the state.
 */
export function layoutFor(input: LayoutInput): NavLayoutId {
  if (input.previewing) return "member";
  if (input.admin) return input.state === "setting_up" ? "setup" : "admin";
  // A manager grant puts a person in the manager's dock; a manager with nothing
  // granted has nothing to put there. A helper stays a resident: the member dock
  // with their entries added (MEMBER_HELPER_ENTRIES), never the manager's.
  return input.anyArea && !input.helperOnly ? "manager" : "member";
}

/**
 * A layout's visible entries. The admin layouts offer the queue only to an
 * admin wearing the manager hat; a hub is resolved to where it opens.
 */
export function navEntriesFor(layout: NavLayoutId, ctx: NavContext, opts: { managerHat?: boolean } = {}): NavEntry[] {
  const out: NavEntry[] = [];
  const ids: readonly string[] =
    isAdminLayout(layout) && opts.managerHat ? ["queue", ...LAYOUT_PAGES[layout]] : LAYOUT_PAGES[layout];
  for (const id of ids) {
    const entry = BY_ID.get(id);
    if (!entry || !meets(entry, ctx) || dockHides(id, ctx)) continue;
    out.push(resolved(entry, ctx));
  }
  if (layout === "member") {
    // A helper's entries: in place of the one they replace, else appended,
    // and never a second slot for a page already in the dock.
    for (const id of MEMBER_HELPER_ENTRIES) {
      const entry = BY_ID.get(id);
      if (!entry || !meets(entry, ctx)) continue;
      const at = entry.replaces ? out.findIndex((e) => e.id === entry.replaces) : -1;
      if (at >= 0) out.splice(at, 1, entry);
      else if (!out.some((e) => e.path === entry.path)) out.push(entry);
    }
    // Pinned pages (docs/spec-pages.md, Decided 5): after the registry's own
    // entries.
    for (const entry of ctx.pinnedPages ?? []) {
      if (meets(entry, ctx) && !out.some((e) => e.id === entry.id || e.path === entry.path)) out.push(entry);
    }
  }
  if (isAdminLayout(layout)) return out;
  // Members and managers: one slot per destination (appPagesFor files them).
  const shown = new Set(out.map((e) => e.id));
  return out
    .filter((e) => !(SHADOWED_BY[e.id] ?? []).some((id) => shown.has(id)));
}

/** Rail order: by app, then by the entry's declared group. A stable sort keeps list order inside one. */
const appRank = (e: NavEntry): number => {
  const at = NAV_APPS.findIndex((a) => a.id === e.app);
  return at * 100 + NAV_APPS[at]!.groups.findIndex((g) => g.id === e.group);
};
const byAppOrder = (a: NavEntry, b: NavEntry): number => appRank(a) - appRank(b);

// ── Apps and groups ─────────────────────────────────────────────────────────

/** Is this group shown to this viewer? A group with no `need` always is. */
export function groupShown(appId: NavAppId, groupId: string, ctx: NavContext): boolean {
  const g = navApp(appId).groups.find((x) => x.id === groupId);
  return !!g && (!g.need || holds(g.need, ctx));
}

/**
 * Where an entry sits for this viewer: its app and group. Null when its group is hidden for them
 * (no group of any app is hidden today; Community has none).
 */
export function placeEntry(entry: NavEntry, ctx: NavContext): { app: NavAppId; group: string | null } | null {
  if (!entry.group) return { app: entry.app, group: null };
  return groupShown(entry.app, entry.group, ctx) ? { app: entry.app, group: entry.group } : null;
}

/**
 * The pages a layout offers, before they are sorted into apps: an admin's are
 * every pill of the layout's hubs (the hubs themselves become the apps);
 * a member's and manager's are the layout's entries, one slot per destination.
 */
function layoutPages(layout: NavLayoutId, ctx: NavContext, opts: { managerHat?: boolean }): NavEntry[] {
  if (!isAdminLayout(layout)) return navEntriesFor(layout, ctx, opts);
  const hubs = layout === "setup" ? [SETUP_HUB] : LAYOUT_PAGES.admin;
  const out: NavEntry[] = [];
  if (opts.managerHat) {
    const queue = BY_ID.get("queue");
    if (queue && meets(queue, ctx)) out.push(queue);
  }
  for (const h of hubs) {
    // A hub stands for its pills; a page listed as itself (Messages) is one. Community's own pills are
    // its five pages instead (plan-community-simple §2), then Pages; the hubs' other pills stay.
    if (isHub(h)) {
      const pills = visiblePills(h, ctx);
      if (h === "community") {
        for (const id of COMMUNITY_PAGES) {
          const page = BY_ID.get(id)!;
          if (meets(page, ctx)) out.push(resolved(page, ctx));
        }
      }
      out.push(...pills.filter((p) => (p.app !== "community" || p.id === "pages-admin") && !(layout === "admin" && p.setupOnly)));
    } else {
      const e = BY_ID.get(h);
      if (e && meets(e, ctx)) out.push(e);
    }
  }
  return out;
}

export interface AppPageList {
  app: NavApp;
  /** Pages with no group, then each group that has a page, in the app's order. */
  ungrouped: NavEntry[];
  groups: { group: NavGroup; entries: NavEntry[] }[];
}

/**
 * The rail's content for a layout: each app with a page this person may open,
 * its pages sorted into groups. Pure; the layout and the hat pick it, `needs`
 * decide what shows.
 */
export function appPagesFor(layout: NavLayoutId, ctx: NavContext, opts: { managerHat?: boolean } = {}): AppPageList[] {
  const pages = layoutPages(layout, ctx, opts);
  const out: AppPageList[] = [];
  for (const id of APP_LAYOUTS[layout] as readonly NavAppId[]) {
    const app = navApp(id);
    const list: AppPageList = { app, ungrouped: [], groups: app.groups.map((group) => ({ group, entries: [] })) };
    for (const e of pages) {
      const at = placeEntry(e, ctx);
      if (!at || at.app !== id) continue;
      if (!at.group) list.ungrouped.push(e);
      else list.groups.find((g) => g.group.id === at.group)?.entries.push(e);
    }
    list.groups = list.groups.filter((g) => g.entries.length > 0);
    if (list.ungrouped.length || list.groups.length) out.push(list);
  }
  return out;
}

/**
 * The phone's app pill: these apps, Messages and More, per layout (spec §2c, "Phone").
 * A resident gets Today, Money, Work, Community; a manager Today, Work and
 * Money (Money only shows when they hold a Money page, as `area:billing`
 * does); an admin Today, Work, Money, Community. What a preset leaves out, and
 * any app of it that has no page for this person, goes behind More.
 */
export const PHONE_APP_SLOTS: Partial<Record<NavLayoutId, readonly NavAppId[]>> = {
  member: ["today", "money", "work", "community"],
  manager: ["today", "work", "money"],
  admin: ["today", "work", "money", "community"],
};

/**
 * Apps that are neither a phone slot nor behind More: below 1024px Messages has
 * a slot of its own in the app pill, between the apps and More (plan-glass-shapes
 * P4), with its own unread badge.
 */
const PHONE_OWN_SLOT: readonly NavAppId[] = ["messages"];

export function phoneAppSlots(
  layout: NavLayoutId,
  offered: readonly NavAppId[],
): { slots: NavAppId[]; more: NavAppId[] } {
  const slots = (PHONE_APP_SLOTS[layout] ?? []).filter((a) => offered.includes(a));
  return { slots, more: offered.filter((a) => !slots.includes(a) && !PHONE_OWN_SLOT.includes(a)) };
}

/** The context an admin previewing the member view is shown: no hats, areas or capabilities. */
export function previewContext(ctx: NavContext): NavContext {
  return { ...ctx, admin: false, capabilities: [], canWork: () => false };
}

/** Where a person's home is: the queue for a manager who can work something, else the org root. */
export function homePathFor(input: { managerHat: boolean; anyArea: boolean }): "/manage" | "/" {
  return input.managerHat && input.anyArea ? "/manage" : "/";
}

// ── Route gates ──────────────────────────────────────────────────────────────

const stripQuery = (p: string) => p.split("?")[0] || "/";

function singleModule(entry: NavEntry): string | null {
  const keys = entry.needs.flatMap((n) => ("module" in n ? [n.module] : []));
  if (keys.length !== 1) return null;
  const k = keys[0];
  return typeof k === "string" ? k : null;
}

/** The route prefixes an entry covers: its path plus `routes`. The org root covers nothing. */
export function coveredPrefixes(entry: NavEntry): string[] {
  if (entry.tabHub) return [];
  return [entry.path, ...(entry.routes ?? [])].map(stripQuery).filter((p) => p !== "/");
}

/**
 * The prefixes an entry's module gates. A path with a query names a tab or a
 * mode of a page another entry owns (Billing is a tab of Organization),
 * so its module hides the entry but never gates that page's route; its
 * `routes` still gate.
 */
export function moduleGatedPrefixes(entry: NavEntry): string[] {
  const own = entry.path.includes("?") ? [] : [entry.path];
  return [...own, ...(entry.routes ?? [])].map(stripQuery).filter((p) => p !== "/");
}

/**
 * module.global's table, built from the registry: every entry with exactly one
 * module key gates its path and `routes` on it (moduleGatedPrefixes). Hubs (a
 * list of modules) gate nothing themselves; their pills do.
 */
export function moduleRoutePrefixes(): { module: string; prefix: string }[] {
  const out = new Map<string, string>();
  for (const e of NAV_ENTRIES) {
    const m = singleModule(e);
    if (!m) continue;
    for (const p of moduleGatedPrefixes(e)) if (!out.has(p)) out.set(p, m);
  }
  for (const g of ROUTE_ONLY_GATES) if (!out.has(g.path)) out.set(g.path, g.module);
  return [...out].map(([prefix, module]) => ({ module, prefix }));
}

const covers = (prefix: string, rel: string) => rel === prefix || rel.startsWith(`${prefix}/`);

/** The module an org-relative route belongs to (longest prefix), or null. */
export function moduleForPath(rel: string): string | null {
  let best: { module: string; len: number } | null = null;
  for (const { module, prefix } of moduleRoutePrefixes()) {
    if (covers(prefix, rel) && (!best || prefix.length > best.len)) best = { module, len: prefix.length };
  }
  return best?.module ?? null;
}

/** The entries whose longest covered prefix matches `rel` (all ties). */
export function entriesForPath(rel: string): NavEntry[] {
  let bestLen = -1;
  let hits: NavEntry[] = [];
  for (const e of NAV_ENTRIES) {
    for (const p of coveredPrefixes(e)) {
      if (!covers(p, rel)) continue;
      if (p.length > bestLen) {
        bestLen = p.length;
        hits = [e];
      } else if (p.length === bestLen && !hits.includes(e)) {
        hits.push(e);
      }
    }
  }
  return hits;
}

/** May this person open `rel`? True when any entry covering it meets its access needs. */
export function routeAllowed(rel: string, ctx: NavContext): boolean {
  const entries = entriesForPath(rel);
  if (!entries.length) return true;
  return entries.some((e) => meetsAccess(e, ctx));
}

// ── Names and order ─────────────────────────────────────────────────────────

/** What a page is filed under: its app, or a group that is a place of its own (Board). */
function headingOf(app: NavAppId, group: string | null | undefined): string {
  const a = navApp(app);
  return a.groups.find((g) => g.id === group && g.need)?.label ?? a.label;
}

/**
 * The eyebrow over a page for this viewer (§3.3): where THEIR app lists file
 * the page, so a resident's Requests read Work and their roster Community, not
 * Board. A page outside their lists answers with the registry's own placing (a
 * pill first). Null for the root and for a path no entry covers (account, ops).
 */
export function appLabelForPath(rel: string, lists: readonly AppPageList[] = []): string | null {
  if (rel === "/" || rel === "") return null;
  let label: string | null = null;
  let len = -1;
  for (const list of lists) {
    const filed = [
      ...list.ungrouped.map((e) => ({ e, group: null as string | null })),
      ...list.groups.flatMap((g) => g.entries.map((e) => ({ e, group: g.group.id }))),
    ];
    for (const { e, group } of filed) {
      // A Community page covers no route as a gate, but it is the page its old routes sit under.
      for (const p of e.tabHub ? (e.match ?? []).map(stripQuery) : coveredPrefixes(e)) {
        if (covers(p, rel) && p.length > len) {
          label = headingOf(list.app.id, group);
          len = p.length;
        }
      }
    }
  }
  if (label) return label;
  const hits = entriesForPath(rel);
  const hit = hits.find((e) => e.section) ?? hits.find((e) => isHub(e.id)) ?? hits[0];
  return hit ? headingOf(hit.app, hit.group) : null;
}

export interface TransitionOrder {
  /** Apps in rail order, with the route prefixes each one holds. */
  apps: { key: NavAppId; match: string[] }[];
  /** App id → its pages, in list order. */
  sections: Partial<Record<NavAppId, { path: string }[]>>;
}

/**
 * The order page transitions slide in: every page a layout can offer, whoever is
 * looking. `hubs` only lend their `match` prefixes to their app.
 */
export function transitionOrder(layout: "admin" | "member"): TransitionOrder {
  const listed = LAYOUT_PAGES[layout].map((id) => BY_ID.get(id)!);
  const hubs = layout === "admin" ? listed : [];
  const pages = (layout === "admin" ? listed.flatMap((h) => (isHub(h.id) ? pillsOf(h.id) : [h])) : listed).sort(byAppOrder);
  const out: TransitionOrder = { apps: [], sections: {} };
  for (const { id } of NAV_APPS) {
    const own = pages.filter((e) => e.app === id);
    if (!own.length) continue;
    const match = [...own, ...hubs.filter((h) => h.app === id)].flatMap((e) => [
      ...(e.path === "/" ? ["__root__"] : [stripQuery(e.path)]),
      ...(e.routes ?? []),
      ...(e.match ?? []),
    ]);
    out.apps.push({ key: id, match: [...new Set(match)] });
    out.sections[id] = own.map((e) => ({ path: e.path }));
  }
  return out;
}
