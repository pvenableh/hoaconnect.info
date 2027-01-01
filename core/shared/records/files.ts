/**
 * A record's file: an expense's receipt, a lease's signed copy, a
 * presentation's slide image, a decision's cover, option images and
 * attachments, an idea's photos, a space map's floor plan, a page's cover and images, a meeting's notice, recording and attachments. It is filed in its community's library, in the
 * Records folder (Expense receipts, Leases, Presentations, Decisions, Ideas, Spaces, Pages; STORAGE_TREE in
 * core/server/utils/org-storage.ts), so each community's files sit together,
 * but it is not a library document: who opens it is the record's rule
 * (expense-receipts.ts, lease-documents.ts, presentation-access.ts,
 * decision-files.ts, meeting-audience.ts), not the
 * library's. A meeting's attachment is uploaded into Records › Meetings; a
 * file attached some other way is marked where the app attaches it
 * (core/server/utils/meeting-files.ts).
 *
 * The `record-` mark in its description keeps it so, as `governing-` and
 * `support-` do for theirs (scripts/lib/public-files.ts, member-files.ts): the
 * public file rule leaves it out even when it is a photo, members cannot edit,
 * replace or delete it through Directus, the asset proxy does not serve it as
 * an ordinary image, and the library shows the Records folder to admins only.
 * It changes through its record, not the file routes.
 *
 * Pure: no Directus.
 */
export const RECORD_FILE_PREFIX = "record-";

export const RECORD_FILE_MARKS = {
  receipt: "record-expense-receipt",
  lease: "record-lease",
  slide: "record-presentation-slide",
  decision: "record-decision",
  meeting: "record-meeting",
  idea: "record-idea",
  spaceMap: "record-space-map",
  page: "record-page",
  financialReport: "record-financial-report",
  /** A project's bids, contracts, plans and photos (core/server/utils/project-files.ts). */
  project: "record-project",
  /** Bank statements and the accountant's papers behind the opening balances (4.11). */
  opening: "record-opening",
  /** The file an import of homes and owners was made from (§2). */
  import: "record-import",
  /** The launch letters as they were downloaded (5.3a). */
  launch: "record-launch",
  /** A phone line's spoken prompt in the custom voice (docs/spec-phone-line.md §13.3). */
  phonePrompt: "record-phone-prompt",
  /** The Zelle code image a community's bank issued (docs/spec-payment-options.md §2.1). */
  zelleQr: "record-zelle-qr",
  /** A file on a question about past finances, or on its answer (core/server/utils/past-question-files.ts). Only that route opens it. */
  pastQuestion: "record-past-question",
  /** An invoice, receipt or check image on past bank rows (core/server/utils/transaction-files.ts). Only its own route opens it. */
  transaction: "record-transaction-file",
  /** A loan's agreement, lender statements and schedules (docs/plan-loan-tracking.md §3.4). Never a document owners or the assistant read. */
  loan: "record-loan",
  /** A vendor's proposal, contract or invoice (core/server/utils/vendor-history.ts). Only its own route opens it. */
  vendor: "record-vendor",
} as const;

export type RecordFileKind = keyof typeof RECORD_FILE_MARKS;

/** The kinds the app uploads into a Records folder (private-uploads.ts): every kind. */
export type UploadedRecordKind = RecordFileKind;

/** The Records subfolder (STORAGE_TREE key) each uploaded kind is filed in. */
export const RECORD_FOLDER_KEYS: Record<
  UploadedRecordKind,
  "records/receipts" | "records/leases" | "records/presentations" | "records/decisions" | "records/ideas" | "records/spaces" | "records/pages" | "records/meetings" | "records/financial-reports" | "records/opening" | "records/imports" | "records/launch" | "records/phone" | "records/projects" | "records/loans" | "records/vendors"
> = {
  receipt: "records/receipts",
  lease: "records/leases",
  slide: "records/presentations",
  decision: "records/decisions",
  idea: "records/ideas",
  spaceMap: "records/spaces",
  page: "records/pages",
  meeting: "records/meetings",
  financialReport: "records/financial-reports",
  opening: "records/opening",
  import: "records/imports",
  launch: "records/launch",
  phonePrompt: "records/phone",
  zelleQr: "records/launch",
  project: "records/projects",
  // Beside the owners' notes on past years, which carry the same kind of file.
  pastQuestion: "records/opening",
  loan: "records/loans",
  vendor: "records/vendors",
  transaction: "records/receipts",
};

/**
 * A file on a question about past finances is read by whoever may read the
 * question, which the library cannot know: every file list leaves it out.
 */
export const NOT_PAST_QUESTION_FILE = {
  _or: [{ description: { _null: true } }, { description: { _neq: RECORD_FILE_MARKS.pastQuestion } }],
};

/** Who may open a transaction's document turns on its row and the owners' switch: every file list leaves it out. */
export const NOT_TRANSACTION_FILE = {
  _or: [{ description: { _null: true } }, { description: { _neq: RECORD_FILE_MARKS.transaction } }],
};

/** What a vendor quoted and was paid is the board's, and some were never hired: every file list leaves it out. */
export const NOT_VENDOR_FILE = {
  _or: [{ description: { _null: true } }, { description: { _neq: RECORD_FILE_MARKS.vendor } }],
};

/** Files only their own route opens: the asset proxy, the file routes and email attachments refuse them, whoever asks. */
export const isOwnRouteFile = (description: unknown): boolean => description === RECORD_FILE_MARKS.pastQuestion || description === RECORD_FILE_MARKS.transaction || description === RECORD_FILE_MARKS.vendor;

/** A loan's papers are the board's: the shareable export leaves them out. */
export const NOT_LOAN_FILE = {
  _or: [{ description: { _null: true } }, { description: { _neq: RECORD_FILE_MARKS.loan } }],
};

/** Why the file routes refuse to change or delete one. */
export const RECORD_FILE_ELSEWHERE = "This file belongs to an expense, a lease, a presentation, a decision, an idea, a space map, a page, a project, a vendor or a meeting. Change it there.";

/** True when a file's description marks it as a record's file. */
export function isRecordFileMarker(description: unknown): boolean {
  return typeof description === "string" && description.startsWith(RECORD_FILE_PREFIX);
}
