// release-notes — what changed in each release LINE, written by hand, shipped
// with the build.
//
// Deliberately NOT a Directus collection. There is one author, the notes are
// about the code in this commit, and a note that ships in the same artifact as
// the feature it describes can never drift out of sync with it or be missing on
// a fresh environment. The cost is that adding a note is a commit — which is the
// same cost as adding the feature.
//
// Keyed by MAJOR.MINOR (the release LINE), never the full version. The patch is
// the git commit count (see core/nuxt.config.ts → resolveAppVersion), so it moves
// on every deploy; writing a note per patch would mean writing one per push.
// "What's new" is a story about a feature line, not about a deploy.

/** One bullet in the sheet. `icon` is a Lucide name (`i-lucide-…`). */
export interface ReleaseHighlight {
  icon?: string;
  title: string;
  body: string;
}

export interface ReleaseNote {
  /** MAJOR.MINOR, e.g. `"2.1"` — matches the `vX.Y` git tag for the line. */
  version: string;
  /** ISO `YYYY-MM-DD` the line was cut. Shown as the sheet's dateline. */
  date: string;
  /** The line's one-sentence headline. */
  title: string;
  highlights: ReleaseHighlight[];
}

/**
 * Newest first. Add a new entry at the TOP whenever `pnpm release:minor` bumps
 * the line — `tests/shared/release-notes.test.ts` fails the build if the current
 * MAJOR.MINOR has no entry, so a release cannot ship silently.
 */
export const RELEASE_NOTES: ReleaseNote[] = [
  {
    // Written ahead of the bump: it shows once `pnpm release:minor` makes this build 2.6.
    version: "2.6",
    date: "2026-12-31",
    title: "Ask the person who remembers",
    highlights: [
      {
        icon: "i-lucide-landmark",
        title: "Bank loans",
        body: "Record a loan once, say which bank lines belong to it, and see what is owed, what it costs and when it ends. Principal is not counted as spending.",
      },
      {
        icon: "i-lucide-message-circle-question",
        title: "Questions about old finances",
        body: "In Past Years, an admin, the President, the Treasurer or the Secretary can put a question to a named person, such as a former treasurer. Open Questions shows who each one waits for.",
      },
      {
        icon: "i-lucide-pencil",
        title: "Answer in your own words",
        body: "A question put to you waits at the top of Past Years. Write what you remember, and change it until the question is closed. If someone answers by phone, the person who asked can write it down.",
      },
      {
        icon: "i-lucide-list-checks",
        title: "Ask about the payment itself",
        body: "Press Ask on a bank row, or tick several on a computer and ask about them together. The question and its answer stay with those rows.",
      },
      {
        icon: "i-lucide-paperclip",
        title: "Add the check or the letter",
        body: "Attach one photo or PDF to a question, and one to its answer. Only the people who can read the question can open them.",
      },
      {
        icon: "i-lucide-bell",
        title: "You hear when it is your turn",
        body: "The bell tells you when you are asked and when your question is answered, without saying what it is about. Finances shows the board how many questions wait for them.",
      },
    ],
  },
  {
    version: "2.5",
    date: "2026-12-17",
    title: "The bank learns how you record each payee",
    highlights: [
      {
        icon: "i-lucide-sparkles",
        title: "Same payee, same answer, one confirm",
        body: "Payments to one payee that you recorded the same way before now sit together on Money, then Bank, and on the Past Years worksheet, with the reason. Confirm the group and every payment in it is recorded.",
      },
      {
        icon: "i-lucide-pencil",
        title: "Change one, and the group asks again",
        body: "Record one payment differently and only that one changes. The group goes back to a suggestion until it has been right again.",
      },
    ],
  },
  {
    version: "2.4",
    date: "2026-12-17",
    title: "Payouts you can follow, and fees a budget can count on",
    highlights: [
      {
        icon: "i-lucide-landmark",
        title: "Bank payments deliver the full dues",
        body: "An owner's bank fee is $3.00 or Stripe's cost, whichever is more. Above about $372.63 it rises with Stripe's cost, to $5.00 at most, so the association receives every dollar of the dues.",
      },
      {
        icon: "i-lucide-wallet",
        title: "With Stripe now, on one line",
        body: "The Payouts tab shows the money from online payments that has not reached your bank yet: what is waiting, when it is released, and what is on its way. Each deposit reads as a sum of its payments, fees and the amount that arrived.",
      },
      {
        icon: "i-lucide-file-spreadsheet",
        title: "A Stripe account sheet for your bookkeeper",
        body: "The bookkeeper's pack has a sheet of every movement in the Stripe account, with a running balance that ends at the same figure as the Payouts tab. Books check confirms the two agree with Stripe.",
      },
      {
        icon: "i-lucide-receipt",
        title: "Fees the community covers show as spending",
        body: "What Stripe and the platform keep beyond what an owner paid appears under Bank and processing fees in Finances, dated by the day of the payment. Nobody has to type it in.",
      },
      {
        icon: "i-lucide-calculator",
        title: "A budget that starts with the fee line",
        body: "When a budget starts, Bank and processing fees is filled in from the last twelve months, or from the dues schedule when there is no history, with one sentence saying why. The board can change it.",
      },
      {
        icon: "i-lucide-sliders-horizontal",
        title: "The price beside the switch",
        body: "In Setup › Payments, the choice for who pays online fees shows what it costs a year and what share of the dues that is, based on how owners pay now.",
      },
    ],
  },
  {
    version: "2.3",
    date: "2026-12-16",
    title: "A phone line for your community: a local number, a menu for your board, and voicemail you can read",
    highlights: [
      {
        icon: "i-lucide-phone",
        title: "A local number of your own",
        body: "Add the Phone line and pick a local number. Callers hear a short menu and choose who they need: a board seat, a person, an office, or the voicemail.",
      },
      {
        icon: "i-lucide-phone-forwarded",
        title: "Calls reach your board without showing anyone's number",
        body: "A call goes to the right person's own phone, who hears who it is for and presses 1 to take it. Nobody's number is shown, and a call nobody takes goes to your community's voicemail, never a personal one.",
      },
      {
        icon: "i-lucide-voicemail",
        title: "Voicemail you can read",
        body: "Messages arrive as a bell, an email and a written transcript, and only the person they were left for, or your admins when no one holds the seat, can hear them.",
      },
      {
        icon: "i-lucide-sliders-horizontal",
        title: "Your words, your hours, a spending limit",
        body: "Write the greeting and the after-hours message, set quiet hours, and choose a natural voice with the Custom voice add-on. A monthly limit stops runaway calls, and you are told at 80 percent.",
      },
      {
        icon: "i-lucide-globe",
        title: "On your site and your board page",
        body: "Show the number in your site's footer and on the board page as \"Call the board\", or keep it private.",
      },
    ],
  },
  {
    version: "2.2",
    date: "2026-12-14",
    title: "Pay from a letter, see your whole account, and send each fund's money to its own bank",
    highlights: [
      {
        icon: "i-lucide-qr-code",
        title: "Pay from a letter or an email",
        body: "Every charge email, reminder and printed statement has a Pay button and a QR code. An owner can pay without signing in, then create an account to turn on autopay.",
      },
      {
        icon: "i-lucide-wallet",
        title: "Your money on one screen",
        body: "Owners see one bill for everything due, a running account ledger with receipts, statements to download, and autopay with the date and amount ahead of each charge.",
      },
      {
        icon: "i-lucide-clipboard-list",
        title: "The treasurer's desk",
        body: "Who owes what and who is late, in plain stages, with reminders sent from one place. A bank deposit with a known name becomes a payment in one step.",
      },
      {
        icon: "i-lucide-file-up",
        title: "Switching in, and launch letters",
        body: "Bring units in from a PayHOA export or a plain spreadsheet, set what each home already owes, and send every home a letter or email with what it owes and its own QR code.",
      },
      {
        icon: "i-lucide-landmark",
        title: "Each fund's money in its own bank",
        body: "A community that routes its funds sends each fund's money to the bank account that fund names, every day. A guided sweep helps move money that landed in the wrong account.",
      },
      {
        icon: "i-lucide-calendar-clock",
        title: "Payment plans",
        body: "An owner can ask to pay in installments. Two board seats approve the plan, and the billing run keeps it on track and tells the owner when an installment is late.",
      },
    ],
  },
  {
    version: "2.1",
    date: "2026-11-05",
    title: "Reminders that send themselves, email you can trust, and an app on your home screen",
    highlights: [
      {
        icon: "i-lucide-bell-ring",
        title: "Automatic reminders",
        body: "Dues, meetings, requests, votes and vendor coverage remind the right people on your community's own clock — each rule off until your board turns it on, and never sent twice.",
      },
      {
        icon: "i-lucide-mail-check",
        title: "Email that respects inboxes",
        body: "One-click unsubscribe, per-household email preferences, bounced addresses held back automatically, scheduled and repeating sends, and progress you can watch while a big send goes out.",
      },
      {
        icon: "i-lucide-smartphone",
        title: "Install HOA Connect",
        body: "Add it to your home screen for push notifications with buttons — Pay, Add to calendar, Open — straight from the alert.",
      },
      {
        icon: "i-lucide-messages-square",
        title: "Channels grew up",
        body: "Direct messages, editing a message you just sent, see who's here, and a discussion thread on every request and project.",
      },
      {
        icon: "i-lucide-file-down",
        title: "Financial reports as a PDF",
        body: "Finances → Reports downloads a print-ready PDF of the same numbers on screen: the monthly summary, income and expenses by category, and delinquency aging.",
      },
      {
        icon: "i-lucide-receipt",
        title: "Refunds on the record",
        body: "A refunded payment now appears in the Community Ledger and puts the charge back to owing — in part or in full, and exactly once.",
      },
    ],
  },
  {
    version: "2.0",
    date: "2026-08-22",
    title: "A calmer workspace that opens on your content",
    highlights: [
      {
        icon: "i-lucide-layout-dashboard",
        title: "Sections open on content, not menus",
        body: "Requests, money, projects and people land you straight on the thing you came for instead of a card menu you have to click through first.",
      },
      {
        icon: "i-lucide-sparkles",
        title: "A new liquid-glass surface",
        body: "Cards, sheets and the dock share one refracted material, so depth reads the same everywhere — in light and dark.",
      },
      {
        icon: "i-lucide-bar-chart-3",
        title: "Charts and glances on the dashboard",
        body: "A chart kit runs across the workspace, the Gantt view is promoted out of its tab, and dashboard widgets are yours to arrange.",
      },
      {
        icon: "i-lucide-shield-check",
        title: "Community isolation, verified",
        body: "Notifications, tasks and project links are each checked against the community you are acting in — never just the record you asked for.",
      },
    ],
  },
];

/**
 * The release LINE for a full version string: `"2.1.1027"` → `"2.1"`.
 *
 * Tolerates the sha7 patch fallback (`"2.1.a1b2c3d"`) that `resolveAppVersion`
 * emits on a shallow, un-deepenable clone — only the first two segments are read.
 */
export function releaseLine(version?: string | null): string | null {
  const m = String(version ?? "").match(/^(\d+)\.(\d+)/);
  return m ? `${m[1]}.${m[2]}` : null;
}

/** The note for a full version string, or `null` when that line has none. */
export function noteForVersion(version?: string | null): ReleaseNote | null {
  const line = releaseLine(version);
  if (!line) return null;
  return RELEASE_NOTES.find((n) => n.version === line) ?? null;
}

/** The newest note — the fallback when the running version can't be read. */
export const LATEST_RELEASE: ReleaseNote | undefined = RELEASE_NOTES[0];

/**
 * localStorage key holding the last release line the user was shown.
 *
 * Storing the LINE (not a boolean) is what makes the sheet self-arming: after
 * 2.1 ships, the stored `"2.0"` no longer matches and the sheet shows once more.
 */
export const WHATS_NEW_SEEN_KEY = "hoa:whats-new-seen-line";

/**
 * What the sheet does on load, given the line stored on this device (`null` when
 * nothing is stored) and the running line. A first visit records the line and
 * stays closed; an older line (a version change) opens it; the same line does nothing.
 */
export function whatsNewAction(stored: string | null, line: string): "open" | "record" | "none" {
  if (stored === line) return "none";
  return stored === null ? "record" : "open";
}
