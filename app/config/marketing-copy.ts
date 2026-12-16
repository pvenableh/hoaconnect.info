// All copy for the platform's marketing page lives here, typed. Later packages
// add their sections below the header and hero. Source: docs/plan-marketing-well-run-building.md §3.

export interface MarketingNavLink {
  label: string;
  /** The id of the section the link scrolls to. */
  target: string;
}

export const MARKETING_HEADER = {
  brand: "HOA Connect",
  links: [
    { label: "Money", target: "money" },
    { label: "Board", target: "board" },
    { label: "Building", target: "building" },
    { label: "Assistant", target: "assistant" },
    { label: "Pricing", target: "pricing" },
  ] satisfies MarketingNavLink[],
  signIn: "Sign in",
} as const;

// The page's title, description and social image. The image is the existing
// courtyard photograph; a proper 1200x630 social image is still to be made.
export const MARKETING_SEO = {
  title: "HOA Connect | The well-run building",
  description:
    "Dues that add up, decisions on the record, a phone that gets answered. HOA Connect gives your board one place to run the building well.",
  image: "/images/cta-bg.webp",
} as const;

export const MARKETING_HERO = {
  eyebrow: "HOA Connect",
  headline: "The well-run building.",
  line: "Dues that add up. Decisions on the record. A phone that gets answered. Everything a good board does, in one place.",
  primary: { label: "See How It Runs", target: "money" },
  secondary: { label: "Join the Waitlist", target: "close" },
} as const;

export const MARKETING_HERO_PHOTO = {
  src: "/images/cta-bg.webp",
  width: 2400,
  height: 1844,
  alt: "A sunlit courtyard with palm trees between low stucco buildings in Miami Beach.",
  caption: "Miami Beach, Florida",
} as const;

// A photograph for a chapter or a slot. Leave `src` out and the page shows the
// "Photo to come" panel; to use a real file, add its `src`, `width`, `height`
// and `alt` (one line each) and nothing else changes. See plan §3.10.
export interface MarketingPhotoCopy {
  src?: string;
  width?: number;
  height?: number;
  alt?: string;
  caption?: string;
  /** What the shot will be; shown in the empty panel. */
  description: string;
}

export interface MarketingChapterCopy {
  id: "money" | "board" | "building";
  number: string;
  eyebrow: string;
  headline: string;
  paragraph: string;
  proof: { title: string; text: string }[];
}

// Wording follows plan §3.3 to §3.5 as reworded after the claims check (§5.5):
// no bank feeds, no QuickBooks, no cameras, no chosen voice.
export const MARKETING_CHAPTERS: MarketingChapterCopy[] = [
  {
    id: "money",
    number: "01",
    eyebrow: "01 · Money",
    headline: "Every dollar accounted for.",
    paragraph:
      "Owners pay one bill with one button. The board sees who has paid, where each fund is kept, and whether the books agree.",
    proof: [
      {
        title: "One bill, one Pay button.",
        text: "Autopay, pay ahead, or pay from a link with no account.",
      },
      {
        title: "Funds kept apart.",
        text: "Operating, reserve and special assessments, each with its own balance and report.",
      },
      {
        title: "The old box of statements, read in.",
        text: "Past years come in from bank statement files, PDFs too, each checked to add up.",
      },
      {
        title: "A books check the board can run.",
        text: "One click shows whether the numbers agree.",
      },
    ],
  },
  {
    id: "board",
    number: "02",
    eyebrow: "02 · Board",
    headline: "Decisions on the record.",
    paragraph:
      "From an owner's idea to a vote to a finished project, every step is written down where the next board will find it.",
    proof: [
      {
        title: "Agendas and minutes.",
        text: "Written, posted as a PDF, quorum recorded, and signed by name on Mid and up.",
      },
      {
        title: "Ballots that count themselves.",
        text: "Weighted by unit, closed on time, results kept.",
      },
      {
        title: "Ideas become projects.",
        text: "An owner's idea moves to a vote, then to a timeline.",
      },
      {
        title: "The board's letter.",
        text: "One email that reads like it came from neighbors.",
      },
    ],
  },
  {
    id: "building",
    number: "03",
    eyebrow: "03 · Building",
    headline: "Someone always answers.",
    paragraph:
      "The building gets its own number, its own website and its own look. Try the switch at the top of this page: it is the same change a community makes to its site.",
    proof: [
      {
        title: "A phone line.",
        text: "A local number with a menu, and voicemail to the right people.",
      },
      {
        title: "A website that designs itself.",
        text: "Pick a look; the builder lays out the rest.",
      },
      {
        title: "Doors, with every view logged.",
        text: "Door activity from Swiftlane, with every view logged.",
      },
      {
        title: "Parking and storage maps.",
        text: "Who has which space, on the floor plan.",
      },
    ],
  },
];

// Optional photograph per chapter. Unused for now (plan §3.10 point 3).
export const MARKETING_CHAPTER_PHOTOS: Partial<
  Record<MarketingChapterCopy["id"], MarketingPhotoCopy>
> = {};

// The strip of three after the Building chapter.
export const MARKETING_PHOTO_STRIP: MarketingPhotoCopy[] = [
  { description: "The mailboxes and the notice board beside them." },
  { description: "A hallway being repainted." },
  { description: "The pool or courtyard, with nobody posed in it." },
];

// The assistant section (plan §3.6). The demo is scripted and makes no server
// call; every name, date and place in it is a sample (plan §5.4).
export const MARKETING_ASSISTANT = {
  id: "assistant",
  eyebrow: "The assistant",
  headline: ["It proposes.", "The board decides."],
  paragraph:
    "The assistant already knows the building, so nobody has to explain the question. It does the legwork, and every step waits for a person to say yes.",
  points: [
    {
      title: "It knows the building.",
      text: "It reads the records, the documents and the page you're on. A ten-word request is enough.",
    },
    {
      title: "You keep the last word.",
      text: "Approve, edit or reject each step. Anything done can be undone, and all of it is on record.",
    },
    {
      title: "Nothing leaves without you.",
      text: "Emails and announcements only ever become drafts. That rule can't be switched off.",
    },
  ],
} as const;

export const MARKETING_ASSISTANT_DEMO = {
  label: "Scripted demo of the assistant",
  bar: "Meetings · March board meeting",
  request: "Schedule the March meeting and draft the notice",
  cards: [
    {
      title: "Schedule the March board meeting",
      body: "Tuesday, March 10 at 7:00 pm, in the lobby. Owners can see it; the agenda starts from February's open items.",
      approved: "Scheduled for March 10.",
    },
    {
      title: "Draft the meeting notice",
      body: "\"Dear neighbors, the board meets Tuesday, March 10 at 7:00 pm in the lobby. The agenda is attached.\" Saved as a draft. Nothing is sent until a person sends it.",
      approved: "Draft saved. It's in Email, ready to send.",
    },
  ],
  edited:
    "In the real app this opens the details to change before you approve.",
  rejected: "Rejected. Nothing changed.",
  skipped: "Skipped. Nothing changed.",
  approve: "Approve",
  edit: "Edit",
  reject: "Reject",
  skip: "Skip",
  undo: "Undo",
  playAgain: "Play Again",
  nothingWaiting: "Nothing waiting",
  oneWaiting: "1 step waiting",
  manyWaiting: (n: number) => `${n} steps waiting`,
  receipt: "Remembered for the board: meetings are held in the lobby at 7:00 pm.",
  forgotten: "Forgotten.",
  free: "Free · from your records",
  mark: "H",
} as const;

// For owners (plan §3.7). The question, the answer and both sources are samples (plan §5.4).
export const MARKETING_OWNERS = {
  id: "owners",
  eyebrow: "For owners",
  headline: "Ask the HOA.",
  paragraph:
    "Owners ask in their own words and get an answer from the community's own records, with the source shown. With the assistant switched off, the same box is a plain search.",
  screen: {
    label:
      "Sample owner question: can I rent my unit for less than six months. The answer, with two sources, the declaration and the house rules.",
    asks: "An owner asks",
    question: "Can I rent my unit for less than six months?",
    answer:
      "No. Leases must run at least six months, and the board must approve the tenant before move-in.",
    sources: ["Declaration · Article 12.3", "House Rules · Leasing"],
  },
} as const;

// Pricing (plan §3.8). Prices and add-on names are read from the data, never typed here.
export const MARKETING_PRICING = {
  id: "pricing",
  eyebrow: "Pricing",
  headline: "One flat price per building.",
  loading: "Loading plans...",
  failed: "Plans could not be loaded. Please try again later.",
  monthly: "Monthly",
  annual: "Annual",
  annualNote: "2 months free",
  perBuilding: "per building",
  contact: "Contact Us",
  getStarted: "Get Started",
  contactPrice: "Contact us",
  customPricing: "Custom pricing",
  popular: "Popular",
  addonsLead: "Add when you need them:",
  signatureLead: "Signature onboarding, a bespoke hand-designed site, from",
} as const;

// Close (plan §3.9).
export const MARKETING_CLOSE = {
  id: "close",
  headline: "Run it well.",
  photo: "/images/hero-1033.webp",
} as const;

// Footer: the links the header no longer carries.
export const MARKETING_FOOTER = {
  brand: "HOA Connect",
  tagline: "Built in Miami Beach",
  links: [
    { label: "Your Data", to: "/your-data" },
    { label: "For Property Managers", to: "/property-managers" },
    { label: "Privacy", to: "/privacy" },
    { label: "Terms", to: "/terms" },
  ],
  signIn: "Sign in",
} as const;
