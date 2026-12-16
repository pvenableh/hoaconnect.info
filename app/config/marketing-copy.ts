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

export const MARKETING_HERO = {
  eyebrow: "HOA Connect",
  headline: "The well-run building.",
  line: "Dues that add up. Decisions on the record. A phone that gets answered. Everything a good board does, in one place.",
  primary: { label: "See How It Runs", target: "money" },
  secondary: { label: "Join the Waitlist", target: "early-access" },
} as const;

export const MARKETING_HERO_PHOTO = {
  src: "/images/cta-bg.webp",
  width: 2400,
  height: 1844,
  alt: "A sunlit courtyard with palm trees between low stucco buildings in Miami Beach.",
  caption: "Miami Beach, Florida",
} as const;
