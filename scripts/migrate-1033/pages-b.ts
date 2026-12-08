/**
 * 1033 Lenox final migration, package M3c: the other six written pages as drafts
 * (docs/spec-1033-final-migration.md §5). Wording is the legacy site's own
 * (`~/Sites/1033/1033/pages/*.vue`); links, charts, tables and vote panels become
 * text. The paint renderings are the published rows of legacy `renderings`.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/pages-b.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/pages-b.ts
 */
import { content, feature, img, runPages, vote, type PageSpec } from "../lib/migrate-1033-pages";

const HOW_TO =
  "Submit Your Vote:\n· View the options below\n· Select your option\n· Submit your vote by email to the board.";

const passed = (deadline: string) => `The deadline, ${deadline}, has passed.`;

// ── Paint and railings ──────────────────────────────────────────────────────
const PAINT: Array<[n: number, file: string, building: string, trim: "Black" | "Grey" | "Glass"]> = [
  [1, "c29bf74d-3729-4da7-bccb-31042041f12f", "White", "Black"],
  [3, "828c98ec-91ca-4f99-831a-3efab8824175", "White with Grey Top", "Black"],
  [4, "96c7abf8-fe6a-46f4-bd9a-bb9dec061f81", "White with Grey Top", "Grey"],
  [5, "0d144670-221c-447b-9168-af9df63e8f32", "White with Grey Top and Bottom", "Black"],
  [6, "ae20f7fd-4fae-4ab4-9387-6c8c38f3750c", "White with Grey Top and Bottom", "Grey"],
  [9, "0a71c613-effa-4d30-82d1-ede7c370133f", "White with Grey Top and Bottom", "Glass"],
];

const paintText = (building: string, trim: "Black" | "Grey" | "Glass") =>
  [
    `Building Color: ${building}`,
    `Railing Color: ${trim}`,
    `Gate Color: ${trim === "Grey" ? "Grey" : "Black"}`,
    trim === "Glass" ? "Extra Cost: $12,500 - $14,000 for glass railings per unit" : "Cost: $6,785.71 per unit",
    ...(trim === "Grey" ? ["Extra Cost: $300 + TBD Cost to paint entry gates grey per unit"] : []),
  ].join("\n");

const paint: PageSpec = {
  slug: "paint-railings",
  title: "Paint and Railings",
  visibility: "members",
  blocks: [
    content({
      title: "Paint and Railings",
      body: "Time to Celebrate the transformation! 🎉🕺🏻💃🏻🍾\n\n✅ The Vote is in!\n\n88% of owners voted and the majority voted for Design Option 1.\n\nWe cannot wait to see our boutique building come to life!\n\nWe are very thankful for you cooperation and participation in the voting process.",
    }),
    content({
      layout: "gallery",
      title: "Designs",
      images: PAINT.map(([n, file, building, trim]) =>
        img(file, { caption_title: `Design: Option ${n}`, caption_body: paintText(building, trim) }),
      ),
      feature_style: "cards",
      feature_columns: 3,
      features: PAINT.map(([n, , building, trim]) => feature(`Design: Option ${n}`, paintText(building, trim))),
    }),
    vote("Submit Your Vote!", "1033 Lenox Design Vote: <your option>", "This vote is closed."),
  ],
};

// ── Door numbers ────────────────────────────────────────────────────────────
const doors: PageSpec = {
  slug: "door-numbers",
  title: "Door Number Designs",
  visibility: "members",
  blocks: [
    content({
      layout: "image-grid",
      title: "Door Number Designs",
      body: `${HOW_TO}\n\nPlease note that your vote it due by: Friday April 4th, 2025 at 11:59PM EST.`,
      images: [
        img("57ffe374-f854-4e8a-9b32-121cde84afb0", { caption_title: "Option 1: Top Justified" }),
        img("8536fd24-7622-4524-ae63-c5bd5dac9ca7", { caption_title: "Option 2: Vertically Stacked" }),
      ],
    }),
    vote("Submit Your Vote", "1033 Lenox Door Number Design Vote: <your option>", passed("Friday April 4th, 2025")),
  ],
};

// ── Doorbell cameras ────────────────────────────────────────────────────────
const BELL_DEADLINE = "Saturday May 24th, 2025 at 11:59PM EST";

const doorbells: PageSpec = {
  slug: "doorbell-cameras",
  title: "Doorbell Cameras",
  visibility: "members",
  blocks: [
    content({
      layout: "image-grid",
      title: "Doorbell Cameras",
      body: [
        "The Board has obtained new doorbell cameras for every unit. This is the approved doorbell camera and will be covered with your HOA.",
        "The goal of this process, on the type of cameras and placement, will help us keep the structural integrity of the building while keeping an aesthetically cohesive experience.",
        "Review the two options below to inform the board of your vote:\n· OPTION 1 - Included in your HOA, the Board will purchase and install a Blink Smart Video Doorbell for you next week.\n· OPTION 2 - Choose to opt out of HOA doorbell and wish to receive a $37.50 credit to your HOA account. Will install an approved doorbell on my own.",
        `Please note that your vote is due by: ${BELL_DEADLINE}.`,
      ].join("\n\n"),
      images: [
        img("5d769212-d30f-4fcb-a143-7322d65ae5ae", { fit: "contain", caption_title: "Option 1: Blink Video Doorbell" }),
        img("28bedf75-dda8-432a-9940-868f7146b357", { fit: "contain", caption_title: "Option 2: Google Nest Doorbell [Similar]" }),
      ],
      feature_style: "cards",
      features: [
        feature(
          "Option 1: Blink Video Doorbell",
          "Free with HOA*\n· $37.50\n· White\n· Wifi\n· Battery Operated\n\nIf you select this option, the Board will buy and install the camera for your unit.\n\n*Selecting this option will not credit your HOA account. Your vote must be in by no later than Saturday May 24th, 2025 11:59pm\n\nDoorbell Details: https://www.bestbuy.com/site/blink-smart-wifi-video-doorbell-wired-battery-operated-white/6481226.p?skuId=6481226",
        ),
        feature(
          "Option 2: Google Nest Doorbell [Similar]",
          "Receive Credit from HOA*\n· $179.99 [Receive credit of $37.50]\n· White\n· Wifi\n· Battery Operated\n\n*For owners who choose this option, the Board will credit their HOA account $37.50. Your vote must be in by no later than Saturday May 24th, 2025 11:59pm\n\nDoorbell Details: https://www.bestbuy.com/site/google-nest-wi-fi-video-doorbell-battery-operated-snow/6473256.p?skuId=6473256",
        ),
      ],
    }),
    content({
      title: "🚪📐 PLACEMENT / INSTALLATION / DESIGN",
      body: "· CAMERA DESIGN: The only approved camera design is WHITE and VERTICAL\n· NO DRILLING on Door or Wall\n· Back Stick ONLY\n· Position on the right door frame (not the wall nor the door itself)\n· Position 5 feet from the bottom to the top of the camera (as shown)\n\nIf you have questions or any problems, please contact the board as soon as possible (before the deadline) so we can assist you.",
    }),
    vote(
      "Submit Your Vote",
      "1033 Lenox Doorbell Camera Vote: <Blink Video Doorbell or Opt Out / Receive Credit>",
      passed("Saturday May 24th, 2025"),
    ),
  ],
};

// ── Elevator interiors ──────────────────────────────────────────────────────
const ELEVATOR_DEADLINE = "Thursday August 7th, 2025 at 11:59PM EST";

const elevatorOption = (n: number, name: string, subtitle: string, bullets: string[], files: [string, string], lead = "") =>
  content({
    layout: "image-grid",
    title: `Option ${n}: ${name}`,
    body: `${lead}${subtitle}`,
    images: files.map((f) => img(f)),
    feature_style: "tiles",
    feature_columns: 4,
    features: bullets.map((b) => feature(b)),
  });

const elevator: PageSpec = {
  slug: "elevator-interiors",
  title: "Elevator Interior Options",
  visibility: "members",
  blocks: [
    elevatorOption(
      1,
      "Metallic Border",
      "vertical panels and wide boarder",
      ["Fox Teak Wood", "Vertical Panels", "Gallery Lights", "Black Floors"],
      ["37f7f6da-312e-4f9c-8039-016ab69b3fad", "ef99b133-98ad-410f-b588-8a9289d474bb"],
      `Submit Your Vote:\n· View the 3 options below\n· Select your option\n· Submit your vote by email to the board.\n\nPlease note that your vote is due by: ${ELEVATOR_DEADLINE}.\n\n`,
    ),
    elevatorOption(
      2,
      "Hotel Chic Dark",
      "horizontal panels - make it look bigger",
      ["Smokey Wood", "Horizontal Panels", "Gallery Lights", "Black Floors"],
      ["c32894e7-9958-4747-9973-793425d45bd4", "910771af-2507-4260-be6f-45b3e97c454d"],
    ),
    elevatorOption(
      3,
      "Hotel Chic Neutral",
      "horizontal panels - make it look bigger",
      ["Fox Teak Wood", "Horizontal Panels", "Gallery Lights", "Black Floors"],
      ["40ae1108-66ac-4558-ad6c-177a7c133be3", "5452fdd8-b42d-43e2-ba63-c3dd9f4375d7"],
    ),
    vote("Submit Your Vote", "1033 Lenox Elevator Interior Vote: <your option>", passed("Thursday August 7th, 2025")),
  ],
};

// ── Exterior floors ─────────────────────────────────────────────────────────
const floors: PageSpec = {
  slug: "exterior-floor-colors",
  title: "Exterior Floors",
  visibility: "members",
  blocks: [
    content({
      layout: "image-below",
      title: "Exterior Floors",
      body: `${HOW_TO}\n\nPlease note that your vote it due by: Tuesday December 17th, 2024 at 11:59PM EST.\n\nColor samples in walkway:`,
      images: [img("d5ceaa72-63ca-44fe-abc7-ef38a76e15d4")],
    }),
    content({
      layout: "image-grid",
      title: "Options",
      images: [
        img("4d4036a1-a449-47e9-bf30-78562f1b235a", { caption_title: "Option 1: Bluestone" }),
        img("dccfb63c-e9d5-45c6-8ebf-c03c41ae970f", { caption_title: "Option 2: Dark Slate" }),
      ],
    }),
    vote("Submit Your Vote", "1033 Lenox Floor Color Vote: <your option>", passed("Tuesday December 17th, 2024")),
  ],
};

// ── Access control ──────────────────────────────────────────────────────────
// Totals as the legacy chart computed them: Swiftlane $2,350 hardware + $1,500
// installation + $29 / $27 / $26 a month; UniFi $4,875 once; Amazon Key $800 +
// $1,500 + $80 a month.
const stat = (value: string, label: string) => ({ value, label });

const access: PageSpec = {
  slug: "access-control",
  title: "Access Control System Comparison",
  intro: "Three-way comparison: UniFi vs Swiftlane vs Amazon Key",
  visibility: "members",
  blocks: [
    content({
      layout: "image-grid",
      title: "The three systems",
      body: "There was a fourth proposal from Teleco featuring a Paxton system. This was removed from consideration due to the cost.\n\nUniFi G3 Intercom: https://ui.com/physical-security/door-access/intercoms\nSwiftreader X intercom: https://swiftlane.com/video-intercom/\nAmazon Key: https://www.amazon.com/b/node=207294570011",
      images: [
        img("0fc7187b-6e83-48e0-b3e3-45fdcf1bfca6", { fit: "contain", caption_title: "UniFi" }),
        img("ef8d28d1-7ad6-47ec-9e7a-4373ad9cb9d7", { fit: "contain", caption_title: "UniFi" }),
        img("aefbb2a4-cc01-460d-a79b-2a627e80df38", { fit: "contain", caption_title: "Swiftlane" }),
        img("9e63d591-d814-439a-b68f-a9de7945c979", { fit: "contain", caption_title: "Swiftlane" }),
        img("f2db37c1-82cb-48c7-b3cd-162fcfbc120b", { fit: "contain", caption_title: "Amazon Key" }),
        img("dcb739e1-93bd-4fea-b187-9e9d3263f987", { fit: "contain", caption_title: "Amazon Key" }),
      ],
    }),
    content({
      title: "Executive Summary",
      feature_style: "cards",
      feature_columns: 3,
      features: [
        feature("📱 Your requirements", "· Mobile app for tenants\n· Facial recognition access (Swiftlane offers per-user)\n· Cloud management for admins\n· Video intercom functionality"),
        feature("✅ Key findings", "· Swiftlane offers facial recognition via per-user model\n· Amazon Key relies on Linear panel for other access control features\n· UniFi most cost-effective with no monthly fees\n· UniFi & Swiftlane save $40/month - no phone line required"),
        feature("⚠️ Considerations", "· UniFi & Amazon: No facial recognition available\n· Amazon can grant 3rd-party access\n· Amazon Key owns user data\n· Amazon retains 100% ownership of all equipment"),
      ],
    }),
    content({
      title: "Requirements Compliance",
      feature_style: "cards",
      features: [
        feature("Mobile App for Tenants", "UniFi G3: Basic UniFi Identity\nSwiftlane: Comprehensive\nAmazon Key: Ring App Only"),
        feature("Facial Recognition", "UniFi G3: None\nSwiftlane: Available - $21.99/year per user\nAmazon Key: None"),
        feature("Cloud Management", "UniFi G3: Professional\nSwiftlane: Enterprise\nAmazon Key: Ring Dashboard"),
        feature("Security Concerns", "UniFi G3: Enterprise Grade\nSwiftlane: Enterprise Grade\nAmazon Key: Documented Vulnerabilities"),
      ],
    }),
    content({
      layout: "stats",
      title: "Cost Breakdown",
      body: "Cumulative cost comparison. Swiftlane totals include its commitment discount: 5% (annual), 10% (3-year), 15% (5-year) on the $30/month base rate. Amazon Key totals include the $40/month phone line.",
      stats: [
        stat("$4,875", "UniFi, 1 year"),
        stat("$4,198", "Swiftlane, 1 year"),
        stat("$3,260", "Amazon Key, 1 year"),
        stat("$4,875", "UniFi, 3 years"),
        stat("$4,822", "Swiftlane, 3 years"),
        stat("$5,180", "Amazon Key, 3 years"),
        stat("$4,875", "UniFi, 5 years"),
        stat("$5,410", "Swiftlane, 5 years"),
        stat("$7,100", "Amazon Key, 5 years"),
      ],
    }),
    content({
      title: "UniFi System",
      eyebrow: "One-time only",
      body: "One-time costs\nHardware + Installation: $4,875\n\nOngoing costs\nMonthly fees: $0\nAnnual recurring: $0\nPhone line required: No\nMonthly savings: $40 (no phone line)\n\nNote: No ongoing costs, but system may become outdated and require updates in 1-2 years",
    }),
    content({
      title: "Swiftlane",
      eyebrow: "Facial recognition available",
      body: [
        "One-time costs\nHardware: $2,350\nInstallation: $1,500",
        "Ongoing costs\nBase monthly cost: $30\nWith 15% (5-year) discount: $26\nPhone line required: No\nMonthly savings: $40 (no phone line)\nFacial Recognition: $21.99/year per resident",
        "Swiftlane is the ONLY system offering facial recognition. With their innovative per-resident model, tenants who want facial recognition can pay $21.99/year individually, making it budget-friendly and optional for residents.",
        "Complete video intercom solution: Full-screen video calls, Face/Mobile/PIN/Voice unlock options, IK10 vandal resistance with replacement insurance, cellular internet fallback, property management integrations, real-time monitoring, and comprehensive delivery management for UPS/FedEx/Amazon with PIN generation and photo logging.",
      ].join("\n\n"),
    }),
    content({
      title: "Amazon Key",
      eyebrow: "Linear integration",
      body: [
        "One-time costs\nActivation Fees: $800\nInstallation + New Linear Panel: $1,500",
        "Ongoing costs\nMonthly subscription: $40\nPhone line monthly: $40\nTotal monthly: $80",
        "Amazon Key Virtual Key + Intercom Boost relies on Linear access panel as an add-on. However, requires maintaining existing phone line infrastructure at $40/month.",
      ].join("\n\n"),
    }),
    content({
      title: "Budget choice: UniFi G3",
      body: "Best value for basic intercom needs without facial recognition.\n\nAdvantages\n· Lowest total cost ($4,875)\n· No monthly fees\n· No phone line required\n· Saves $40/month vs Amazon Key\n· Enterprise-grade security\n· Installation included",
    }),
    content({
      layout: "stats",
      title: "Monthly savings",
      body: "UniFi and Swiftlane eliminate phone line costs, saving significant money long-term. Over 5 years, this represents $2,400 in additional savings versus Amazon Key.",
      stats: [
        stat("$0", "UniFi phone line per month (saves $40)"),
        stat("$0", "Swiftlane phone line per month (saves $40)"),
        stat("$40", "Amazon Key phone line per month"),
        stat("$2,400", "5-year savings"),
      ],
    }),
    content({
      title: "Security concerns",
      body: [
        "Amazon Key has documented security vulnerabilities including AWS cloud service exploits and data privacy concerns. Consider security implications for building access control.",
        "Documented vulnerabilities\n· AWS Cloud Service Exploits: Multiple CVE reports in 2024-2025\n· Buffer Overflow Issues: Client VPN vulnerabilities allowing elevated privileges\n· Data Privacy Concerns: All resident data stored within Amazon ecosystem\n· Limited Control: Property managers have minimal data visibility",
        "Service limitations\n· Amazon-Centric Design: Optimized primarily for Amazon deliveries\n· Ring App Dependency: Requires residents to use Amazon's Ring app\n· Limited Integration: Poor compatibility with third-party property management systems\n· Ongoing Costs: Subscription + phone line = $80/month total",
      ].join("\n\n"),
    }),
    content({
      title: "Recommendation & next steps",
      body: "Swiftlane: facial recognition & security leader. Swiftlane's innovative per-user facial recognition model allows residents to opt-in individually, plus offers the highest security features including IK10 vandal resistance and loiter monitoring.\n\nSwiftlane advantages\n· Only facial recognition option\n· IK10 vandal-resistant rating\n· Loiter monitoring with AI alerts\n· Unlimited cloud video storage\n· No phone line required (saves $40/month)\n· 15% discount for 5-year commitment",
      feature_style: "cards",
      feature_columns: 3,
      features: [
        feature("Choose Swiftlane if", "· Facial recognition is important to you\n· You want the highest security features\n· You want the lowest subscription plan\n· You want to eliminate phone line costs\n· Advanced video monitoring is needed"),
        feature("Choose UniFi if", "· Budget is the primary concern\n· You prefer one-time payment\n· Basic intercom features are sufficient\n· You want enterprise-grade security\n· No ongoing monthly fees preferred"),
        feature("Choose Amazon Key if", "· You want to keep anitquated Linear system\n· Budget allows for higher monthly costs\n· Ring app convenience appeals to residents\n· You can accept ongoing phone line costs\n· Security/privacy trade-offs are acceptable"),
      ],
    }),
    content({
      title: "Detailed feature comparison",
      feature_style: "cards",
      features: (
        [
          ["Real-Time Monitoring", "Basic activity logs", "Full real-time monitoring & alerts", "Ring app notifications only"],
          ["Delivery Management", "Manual access only", "UPS/FedEx/Amazon PIN generation + photo logging", "Amazon deliveries only"],
          ["Facial Recognition", "Not available", "$21.99/year per user", "Not available"],
          ["Security Features", "Standard security", "IK10 vandal resistance + insurance, cellular fallback + loiter monitoring", "Known vulnerabilities"],
          ["Access Methods", "Mobile app, cards", "Face, Mobile, PIN, Voice, Landline", "Ring app, codes"],
          ["Installation Type", "Wired (PoE)", "Wireless/Wired + cellular backup", "Relies on Linear"],
          ["Monthly Costs", "No ongoing fees", "$26/month (with discount)", "$120/month (includes phone line)"],
          ["Equipment", "100% Ownership", "100% Ownership", "Amazon retains owndership"],
          ["Data Safety", "Encrypted transmission", "Enterprise-grade security", "Amazon owns all user data"],
          ["3rd Party Access", "Control all access", "Control all access", "Amazon can authorize access [we are responsible for 3rd-party actions]"],
        ] as const
      ).map(([name, unifi, swift, amazon]) => feature(name, `UniFi G3: ${unifi}\nSwiftlane: ${swift}\nAmazon Key: ${amazon}`)),
    }),
  ],
};

runPages("b", [paint, doors, doorbells, elevator, floors, access]).catch((e) => {
  console.error(e);
  process.exit(1);
});
