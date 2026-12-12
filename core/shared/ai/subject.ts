/**
 * What a question is about (docs/plan-ai-access.md §2.18), from a word table
 * read with guided search's own matcher (core/shared/search/terms.ts): plurals
 * and synonyms count as they do in search. No model call.
 *
 * The operator console groups and filters by it; `other` is the list that shows
 * which subjects, words and synonyms to add.
 *
 * Pure.
 */
import { termScore } from "../search/terms";

export const AI_SUBJECTS = [
  "dues",
  "rules",
  "pets",
  "parking",
  "rentals",
  "maintenance",
  "meetings",
  "board",
  "projects",
  "vendors",
  "members",
  "communications",
  "other",
] as const;
export type AiSubject = (typeof AI_SUBJECTS)[number];

export const AI_SUBJECT_LABELS: Record<AiSubject, string> = {
  dues: "Dues and payments",
  rules: "Rules and governing documents",
  pets: "Pets",
  parking: "Parking and vehicles",
  rentals: "Rentals and leases",
  maintenance: "Maintenance and requests",
  meetings: "Meetings and minutes",
  board: "Board and elections",
  projects: "Projects",
  vendors: "Vendors",
  members: "Members and units",
  communications: "Communications",
  other: "Other",
};

/**
 * Words per subject, with the weight one hit carries: a narrow topic (3)
 * outweighs the word it is asked with ("the rules about pets" is about pets).
 * Order breaks a tie.
 */
const TABLE: ReadonlyArray<{ subject: AiSubject; weight: number; words: readonly string[] }> = [
  { subject: "pets", weight: 3, words: ["pet", "cat", "leash"] },
  { subject: "parking", weight: 3, words: ["parking", "vehicle", "garage", "towing", "charger", "ev"] },
  { subject: "rentals", weight: 3, words: ["rental", "lease", "sublet", "airbnb"] },
  {
    subject: "dues",
    weight: 2,
    words: [
      "dues", "payment", "balance", "owe", "owed", "owes", "overdue", "late", "reserve", "fund", "budget", "billing",
      "charge", "premium", "insurance", "utility", "utilities", "expense", "financial", "money", "cost",
    ],
  },
  {
    subject: "maintenance",
    weight: 2,
    words: ["maintenance", "repair", "request", "ticket", "broken", "leak", "replace", "violation", "trash", "plumbing", "elevator", "gate", "light", "fob", "access", "pool"],
  },
  { subject: "meetings", weight: 2, words: ["meeting", "minutes", "agenda", "quorum"] },
  { subject: "board", weight: 2, words: ["board", "president", "treasurer", "secretary", "election", "vote", "officer", "candidate"] },
  { subject: "vendors", weight: 2, words: ["vendor", "contractor", "landscaper", "landscaping"] },
  { subject: "projects", weight: 2, words: ["project", "renovation", "roof", "paint", "construction", "idea", "potluck"] },
  { subject: "communications", weight: 2, words: ["announcement", "communication", "notice", "email", "newsletter", "reminder", "message"] },
  { subject: "rules", weight: 1, words: ["rule", "bylaws", "covenant", "declaration", "document", "governing", "policy", "article"] },
  { subject: "members", weight: 1, words: ["member", "owner", "resident", "neighbor", "directory", "address", "contact", "profile"] },
];

/** A focused record's type, for a question whose words say nothing. */
const ENTITY_SUBJECT: Readonly<Record<string, AiSubject>> = {
  payment_request: "dues",
  payment: "dues",
  request: "maintenance",
  ticket: "maintenance",
  violation: "maintenance",
  meeting: "meetings",
  project: "projects",
  vendor: "vendors",
  member: "members",
  unit: "members",
  announcement: "communications",
  email: "communications",
  channel: "communications",
  document: "rules",
  poll: "board",
  idea: "projects",
};

/** Words the matcher would read too widely as a prefix ("due" in "duet"). */
const EXACT = new Set(["cat", "ev", "late", "gate", "pool"]);

export function subjectFor(question: string | null | undefined, entityType?: string | null): AiSubject {
  const text = String(question ?? "");
  let best: AiSubject | null = null;
  let top = 0;
  for (const { subject, weight, words } of TABLE) {
    const hits = words.filter((w) => termScore(text, w) >= (EXACT.has(w) ? 3 : 2)).length;
    const score = hits * weight;
    if (score > top) {
      top = score;
      best = subject;
    }
  }
  return best ?? ENTITY_SUBJECT[String(entityType ?? "")] ?? "other";
}
