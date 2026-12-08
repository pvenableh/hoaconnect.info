/**
 * 1033 Lenox final migration, package M3g: move the 10 written drafts onto the
 * themed page blocks (docs/spec-page-themes.md §3). Updates `blocks`, `intro` and
 * `cover` of an existing page, only while it is a draft; status and visibility
 * are never sent. Every block must pass the normalizer unchanged.
 *
 * The four access-control PDFs go into Documents › Access control as DRAFT
 * documents; the page's documents block lists them once an admin publishes them.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/pages-rework.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/pages-rework.ts
 */
import { DRY, appendLog, copyFile, dryUuid, findOne, getOrg, orgFolder, readTarget, tgt } from "../lib/migrate-1033";
import { checkPageBody, normalizePageBlocksWithReport, pageBlockFileIds } from "../../core/shared/pages/blocks";
import { checkPageIntro } from "../../core/shared/pages/records";
import { RECORD_FILE_MARKS } from "../../core/shared/records/files";

const EMAIL = "lenoxplazaboard@gmail.com";
const PARKING_MAP = "81a4cf9a-88cc-4215-9d21-5a82e91ab276";

// ── Builders ────────────────────────────────────────────────────────────────
type Fields = Record<string, unknown>;
const head = (number_label: string, category: string, title: string, body = ""): Fields => ({ number_label, category, title, body });
const block = (type: string, fields: Fields) => ({ type, enabled: true, ...fields });
const content = (fields: Fields) => block("content", { layout: "text-image", ...fields });
const cards = (fields: Fields) => content({ feature_style: "cards", ...fields });
const info = (fields: Fields) => block("info_cards", fields);
const options = (fields: Fields) => block("option_cards", fields);
const compare = (fields: Fields) => block("compare", fields);
const link = (label: string, url: string) => ({ label, url });
const features = (rows: Array<[string, string?]>) => rows.map(([title, text = ""]) => ({ title, text }));
const item = (title: string, text: string, extra: Fields = {}) => ({ title, ...(text ? { text } : {}), ...extra });
const items = (rows: Array<[string, string]>) => rows.map(([title, text]) => item(title, text));
const image = (file: string, fit: "cover" | "contain" = "cover", alt = "") => ({ file, alt, fit });
const option = (title: string, fields: Fields = {}) => ({ title, ...fields });
/** Every 1033 vote is closed (spec §5 Q2). */
const vote = (subject: string, deadline: string | null = null, note = "") => ({ email: EMAIL, subject, deadline, closed: true, note });

interface Rework {
  slug: string;
  /** Set only where the spec changes it. */
  intro?: string;
  cover?: string;
  blocks: Array<Record<string, any>>;
}

// ── Welcome ─────────────────────────────────────────────────────────────────
const welcome: Rework = {
  slug: "welcome",
  intro:
    "We are a 28-unit boutique residence in the heart of Miami Beach's Flamingo Park neighborhood. We're glad to have you as part of our community.\n\nThis page contains important information about your unit, building rules, and community resources. Please review it carefully and keep it for your records.",
  cover: "48693e40-9f54-45e7-83cb-3c537b7effda",
  blocks: [
    block("banner", { eyebrow: "Miami Beach · Flamingo Park", tagline: "The Smart Life in South Beach" }),
    info({
      ...head("01", "First Floor", "Building Amenities", "Our building has several shared spaces on the first floor."),
      columns: 2,
      items: [
        item("Trash & Recycling Room", "", { label: "Room 104" }),
        item("Laundry Room", "", { label: "Room 103" }),
        item("Storage", "Not currently open — stay tuned", { label: "Room 102" }),
        item("Clubhouse", "Board meetings — under development", { label: "Room 101" }),
      ],
    }),
    info({
      ...head("02", "Amenities", "Laundry Room"),
      items: [
        { label: "Access Code", value: "2501#" },
        item("Wash Connect App", "Our laundry machines operate through the Wash Connect app. Download it from the App Store or Google Play, create an account, and add a payment method. You'll be able to start and pay for machines directly from your phone.\n\nWe ask that you please wipe down the machines after each use.", {
          links: [
            link("Download for iPhone", "https://apps.apple.com/us/app/wash-connect/id1469627109"),
            link("Download for Android", "https://play.google.com/store/apps/details?id=com.wash.connect&hl=en_US"),
            link("Wash Connect Help Center", "https://www.wash.com/wash-connect-help/"),
          ],
        }),
        item("Usage Guidelines", "The laundromat is for Lenox Plaza residents only. Please do not share the access code with anyone who does not live at the property.\n\n· Keep washer doors open when not in use\n· Close the entrance door when finished\n\nAll laundry room activities are monitored by 24-hour video camera."),
      ],
    }),
    info({
      ...head("03", "Building Operations", "Trash & Recycling", "The trash room is under 24-hour video surveillance.\nAccess Code: 2501#"),
      items: [
        item("Trash", "· All trash must be placed in the large dumpster — lids must remain down at all times\n· Pickup schedule: Monday, Wednesday, and Friday\n· At no time should trash be placed outside the bin in the trash room"),
        item("Recycling", "· All recycling boxes must be broken down and placed in the recycling bin\n· If the recycle bin is full, place items in the trash bin\n· At no time should recycled items be left outside of the bins"),
        item("Large Item Disposal", "· Large items (furniture, appliances, etc.) are NOT to be disposed in the trash room or bin\n· Residents are responsible for disposing of large items at the city dump\n· Every 1st weekend of each month: drop off large items at the city dumpster at 140 MacArthur Causeway", {
          links: [link("Miami Beach Sanitation Department", "https://www.miamibeachfl.gov/city-hall/public-works/sanitation-division/")],
        }),
      ],
    }),
    content({
      layout: "image-below",
      ...head("04", "Parking", "Garage & Parking", "There is one parking space per unit. Please keep the following rules in mind:\n\n· All vehicles must be registered with the board\n· Work vans and motorcycles are not allowed in the garage\n· No mechanical work on vehicles in the garage\n· Parking spots must be kept clean\n· No storage of objects or items in the garage"),
      images: [{ file: "81a4cf9a-88cc-4215-9d21-5a82e91ab276", fit: "contain", caption_title: "Parking Map" }],
      links: [link("View full parking map", `/api/directus/assets/${PARKING_MAP}`)],
    }),
    info({
      ...head("05", "Street Parking", "Zone 2 Resident Parking", "As a Miami Beach resident, you can apply for a discounted resident parking permit that gives you significant savings on metered street parking throughout Zone 2."),
      items: [
        item("Resident permit", "", {
          links: [
            link("Resident Parking Discounts Info", "https://www.miamibeachfl.gov/city-hall/parking/residents-only/resident-parking-discounts/"),
            link("Apply Online for Resident Permit", "https://cmb.my.site.com/permit/s/"),
          ],
        }),
        item("Neighborly Tip", "ZONE 2 on the beach is the most extensive — so if you want to go to Lincoln Rd you can park pretty close, or Ocean Drive. And when you pay for ParkMobile it is a fraction of the price."),
      ],
    }),
    info({
      ...head("06", "Community", "Rules & Regulations"),
      columns: 2,
      items: [
        item("Unit Usage", "· Maximum of 2 persons per unit (2 adults, or 1 adult and a child)\n· Units may not be used for commercial work where patrons visit"),
        item("Pets", "· One pet per unit allowed\n· All pets must have proper documentation and be approved by the board\n· Pets must be leashed at all times and may not use the premises as a bathroom"),
        item("Balcony", "· No decorations on walls or ceilings\n· No storage containers on the balcony\n· Furniture must not be taller than the railing\n· No hanging items over the balcony railings — this is a violation"),
        item("Rentals & Short-Term", "· All tenants must go through the approval process with required documentation\n· Absolutely no Airbnb or short-term rentals"),
        item("Bikes", "· Maximum of 2 bikes per unit on the bike racks"),
      ],
    }),
    content({
      ...head("07", "Security", "Swiftlane Access Control", "1033 Lenox uses Swiftlane — a facial recognition and mobile access system — for building entry. You will receive an email invitation from verification@swiftlane.com to set up your account.\n\nWorkspace: 1033lenox\n\nQuick Setup\n1. Download the Swiftlane app from the App Store or Google Play\n2. Enter workspace: 1033lenox\n3. Enter the email from your invite\n4. Check your email for the verification code\n5. Enter the code and accept terms\n6. Optionally set up Face ID and enable Bluetooth\n\nFacial recognition and visitor passes include a free 30-day trial. After that, the optional subscription is $21.99/year per user. PIN and mobile app access are always free."),
      images: [{ file: "6f5f0c1f-1b7f-45ea-9f79-f4c763a7bbbd", fit: "contain" }],
      links: [link("Full Setup Guide & Downloads", "https://www.1033lenox.com/announcements/email/swiftlane-onboarding-guide")],
    }),
    info({
      ...head("08", "Getting Started", "Getting Connected"),
      columns: 2,
      items: [
        item("WiFi", "You can contact Verizon or Breezeline for your personal WiFi connection."),
        item("WhatsApp Group", "You will be added to our building's WhatsApp group, which we use for important updates, announcements, and community communication. Please keep an eye out for your invitation."),
        item("You're in the System", "Your information has been entered into our building management system, so you're all set from an administrative standpoint. You will receive emails with community updates, announcements, and more."),
        item("Stay in Touch", "The Board is here to help. If you ever have questions, concerns, or need assistance with anything related to the building, please don't hesitate to reach out to us directly."),
      ],
    }),
    content({
      continues: true,
      callout: {
        eyebrow: "Questions?",
        body: `For any questions, concerns, or to update your information, please contact management: ${EMAIL} · 786.395.3049\n\nSincerely,\nLenox Plaza Association Board of Directors\n\nCamila Hoffman, President\nAlejandro Salinas, Vice-President\nPeter Wyatt, Secretary\nNenad Rakita, Treasurer\nNidia Cortes, Board Member`,
      },
    }),
  ],
};

const volunteer: Rework = {
  slug: "volunteer",
  blocks: [
    info({
      ...head("", "", "", "Volunteer at 1033 Lenox. Choose a category:"),
      columns: 2,
      items: [item("Landscape 🪴🌴", ""), item("Cleaning 🧹🧽", ""), item("Anything ✨", "")].map((i) => ({ ...i, label: "Volunteer" })),
    }),
    content({ layout: "text-image", title: "Requests", body: "Open Requests and send a new request.", links: [link("Open Requests", "/1033-lenox/requests")] }),
  ],
};

const budget: Rework = {
  slug: "budget-surplus-2024",
  blocks: [
    options({
      ...head("", "", "", "As outlined in our Feb 4th, 2025 meeting and discussed in our Feb 24th, 2025 meeting, there is a surplus of $900 per unit from the 2024 budget. In the Feb 24th, 2025 meeting, it was explained that owners will be able to vote on how they want to utilize this $900.\n\nPlease note a non-vote or late vote defaults to Option 1 (40YR Balance)."),
      columns: 3,
      options: [
        option("40YR Balance", { eyebrow: "Option 1", text: "Credit towards my 40YR account balance." }),
        option("HOA Dues", { eyebrow: "Option 2", text: "Credit towards my Q2 HOA dues." }),
        option("Reserves", { eyebrow: "Option 3", text: "Use towards reserves (please note unless 75% of owners decide on reserves, your vote will be moved to DEFAULT option (#1)." }),
      ],
      vote: vote("1033 Lenox 2024 Budget Surplus Vote", "2025-03-04T23:59:00-05:00"),
    }),
  ],
};

// ── Storage lockers ─────────────────────────────────────────────────────────
const BEFORE: Array<[string, string]> = [
  ["bb172d1b-1aed-49ab-9765-6661751dfe27", "A car transmission, carried out of the storage room"],
  ["ba49c187-9f4c-40b3-a49d-be872f1aba0f", "Chairs, bins, furniture and bags piled wall to wall"],
  ["30b08aed-9903-4e5d-9ca6-23697323bd85", "Bikes, lamps, rugs and boxes stacked to the pipes"],
  ["60e91496-6e56-4059-8443-fd516494f6ad", "A toilet and chemical jugs buried in the pile"],
  ["c7c3e98f-03a2-43d4-b15c-d7e104f5c976", "Unmarked boxes, paint cans and trash bags"],
  ["18d0799f-fba0-4a0e-967d-1e2b78f1be8c", "Tangled bikes and water-damaged boxes"],
];

const lockers: Rework = {
  slug: "storage-lockers",
  intro:
    "Our storage room is an asset. It's time to reopen it — but let's work together to get it done right. We're asking every owner to review the proposal: lockers that keep the room organized, your belongings secure, and the setup fair to all. Installation would be funded by a one-time assessment of about $320 per unit that includes tax, shipping and installation.",
  blocks: [
    content({
      layout: "gallery",
      ...head("01", "Before", "Why the room needs a system", "Photos from a past clean-out show what builds up in a shared room with no assigned space."),
      images: BEFORE.map(([file, caption_title]) => ({ file, caption_title })),
    }),
    cards({
      continues: true,
      features: features([
        ["No assigned space", "The room is shared with no record of what belongs to whom, so a few items can take over space meant for everyone."],
        ["Floor markings only go so far", "We tried outlined floor spaces for all 28 units. Without walls or doors, items drifted beyond their spaces and were hard to keep in place."],
        ["Unclaimed items and safety", "Past clean-outs turned up broken bikes, old furniture, a toilet, chemicals, and even a car transmission. Unclaimed items are a fire, pest, and liability concern for every owner."],
        ["Nothing is secure", "Anything stored today is open to anyone with access to the room, so many residents choose not to use it at all."],
        ["Secure & private", "Every unit gets its own lockable, see-through wire locker. Only you have the key."],
        ["Fair to all 28 units", "The same space for every apartment - no first-come, first-served, no one spilling into your area."],
        ["Room for beach life", "Beach chairs, a cooler, luggage, tools, holiday decorations - out of your one-bedroom and into storage."],
        ["Adds value", "After major investment into our building, dedicated storage is an amenity buyers and renters in Miami Beach look for."],
      ]),
    }),
    content({
      layout: "stats",
      ...head("02", "The proposal", "The proposal", "Replace the open floor with 14 double-stacked wire storage lockers - 28 lockers total, one assigned to each unit."),
      stats: [
        { value: "28", label: "Units, one locker each" },
        { value: "36″ × 36″ × 45″", label: "Locker size (W × D × H)" },
        { value: "~34 cu ft", label: "Storage per unit" },
        { value: "~$320", label: "One-time assessment per unit*" },
      ],
      tagline: "*Estimate includes $30-$35 per unit for installation. The final assessment amount will be confirmed before ordering.",
    }),
    content({
      layout: "image-grid",
      continues: true,
      title: "The locker",
      body: "A commercial-grade Uline wire double locker: a 36″ × 36″ footprint, 90″ tall, split into two separately locking 45″ compartments. Each unit gets one compartment - room for a shop vac, bins, luggage or beach gear. The open mesh keeps air moving and lets anyone see at a glance that nothing hazardous is being stored.",
      images: [
        { file: "fc12d1b5-7ad5-4566-bfcf-18a84c79eb82", fit: "contain", caption_title: "The locker" },
        { file: "b2a911c2-ed65-4698-81c9-4616138e209e", fit: "contain", caption_title: "Concept rendering for reference." },
      ],
    }),
    info({
      ...head("03", "Layout", "Layout options", "The room is 18′ 4″ wide by 17′ 6″ long. Both layouts fit all 28 lockers with clear aisles; the board will choose the final arrangement with the installer."),
      columns: 3,
      items: [
        item("Layout A: Perimeter", "Lockers line the walls of the room. 14 footprints × 2 stacked lockers = 28 lockers."),
        item("Layout B: Center island", "Lockers along the two side walls and in an island in the middle. 14 footprints × 2 stacked lockers = 28 lockers."),
        item("Building wall storage", "Layout B also keeps a strip of one wall for building storage."),
      ],
    }),
    options({
      ...head("04", "Vote", "Submit your vote", "Add your unit number (201-214 or 301-314) to the email subject. You can also reply to the announcement email with your vote. Questions or problems? Contact the board before the deadline so we can help."),
      columns: 2,
      options: [
        option("YES", { eyebrow: "Install lockers", text: "Install 14 double storage lockers, one secure locker for every unit. Paid through a one-time assessment of about $320 per unit, including installation." }),
        option("NO", { eyebrow: "Divide without lockers", text: "Divide the room into marked floor spaces for each unit, with no lockers or doors. No locker assessment." }),
      ],
      vote: vote("1033 Lenox Storage Locker Vote", "2026-09-28T23:59:00-04:00"),
    }),
  ],
};

// ── Paint and railings ──────────────────────────────────────────────────────
const PAINT: Array<[n: number, file: string, building: string, trim: "Black" | "Grey" | "Glass"]> = [
  [1, "c29bf74d-3729-4da7-bccb-31042041f12f", "White", "Black"],
  [3, "828c98ec-91ca-4f99-831a-3efab8824175", "White with Grey Top", "Black"],
  [4, "96c7abf8-fe6a-46f4-bd9a-bb9dec061f81", "White with Grey Top", "Grey"],
  [5, "0d144670-221c-447b-9168-af9df63e8f32", "White with Grey Top and Bottom", "Black"],
  [6, "ae20f7fd-4fae-4ab4-9387-6c8c38f3750c", "White with Grey Top and Bottom", "Grey"],
  [9, "0a71c613-effa-4d30-82d1-ede7c370133f", "White with Grey Top and Bottom", "Glass"],
];

const paint: Rework = {
  slug: "paint-railings",
  blocks: [
    content({
      layout: "text-image",
      title: "Time to Celebrate the transformation! 🎉🕺🏻💃🏻🍾",
      body: "✅ The Vote is in!\n\n88% of owners voted and the majority voted for Design Option 1.\n\nWe cannot wait to see our boutique building come to life!\n\nWe are very thankful for you cooperation and participation in the voting process.",
    }),
    options({
      columns: 1,
      options: PAINT.map(([n, file, building, trim]) =>
        option(`Design: Option ${n}`, {
          chips: [`Building: ${building}`, `Railing: ${trim}`, `Gate: ${trim === "Grey" ? "Grey" : "Black"}`],
          text: [
            trim === "Glass" ? "Extra Cost: $12,500 - $14,000 for glass railings per unit" : "Cost: $6,785.71 per unit",
            ...(trim === "Grey" ? ["Extra Cost: $300 + TBD Cost to paint entry gates grey per unit"] : []),
          ].join("\n"),
          images: [image(file, "cover", `Design option ${n}`)],
          selected: n === 1,
        }),
      ),
      vote: vote("1033 Lenox Design Vote"),
    }),
  ],
};

const doors: Rework = {
  slug: "door-numbers",
  blocks: [
    options({
      columns: 2,
      options: [
        option("Top Justified", { eyebrow: "Option 1", images: [image("57ffe374-f854-4e8a-9b32-121cde84afb0", "cover", "Top justified door number")] }),
        option("Vertically Stacked", { eyebrow: "Option 2", images: [image("8536fd24-7622-4524-ae63-c5bd5dac9ca7", "cover", "Vertically stacked door number")] }),
      ],
      vote: vote("1033 Lenox Door Number Design Vote", "2025-04-04T23:59:00-04:00"),
    }),
  ],
};

const BLINK = "https://www.bestbuy.com/site/blink-smart-wifi-video-doorbell-wired-battery-operated-white/6481226.p?skuId=6481226";
const NEST = "https://www.bestbuy.com/site/google-nest-wi-fi-video-doorbell-battery-operated-snow/6473256.p?skuId=6473256";

const doorbells: Rework = {
  slug: "doorbell-cameras",
  blocks: [
    options({
      ...head("", "", "", "The Board has obtained new doorbell cameras for every unit. This is the approved doorbell camera and will be covered with your HOA.\n\nThe goal of this process, on the type of cameras and placement, will help us keep the structural integrity of the building while keeping an aesthetically cohesive experience.\n\n· OPTION 1 - Included in your HOA, the Board will purchase and install a Blink Smart Video Doorbell for you next week.\n· OPTION 2 - Choose to opt out of HOA doorbell and wish to receive a $37.50 credit to your HOA account. Will install an approved doorbell on my own."),
      columns: 2,
      options: [
        option("Blink Video Doorbell", {
          eyebrow: "Option 1",
          text: "Free with HOA*\n$37.50\n\nIf you select this option, the Board will buy and install the camera for your unit.\n\n*Selecting this option will not credit your HOA account.",
          chips: ["White", "Wifi", "Battery Operated"],
          images: [image("5d769212-d30f-4fcb-a143-7322d65ae5ae", "contain", "Blink video doorbell")],
          links: [link("Doorbell Details", BLINK)],
        }),
        option("Google Nest Doorbell [Similar]", {
          eyebrow: "Option 2",
          text: "Receive Credit from HOA*\n$179.99 [Receive credit of $37.50]\n\n*For owners who choose this option, the Board will credit their HOA account $37.50.",
          chips: ["White", "Wifi", "Battery Operated"],
          images: [image("28bedf75-dda8-432a-9940-868f7146b357", "contain", "Google Nest doorbell")],
          links: [link("Doorbell Details", NEST)],
        }),
      ],
      vote: vote("1033 Lenox Doorbell Camera Vote", "2025-05-24T23:59:00-04:00"),
    }),
    content({
      layout: "text-image",
      title: "🚪📐 PLACEMENT / INSTALLATION / DESIGN",
      body: "· CAMERA DESIGN: The only approved camera design is WHITE and VERTICAL\n· NO DRILLING on Door or Wall\n· Back Stick ONLY\n· Position on the right door frame (not the wall nor the door itself)\n· Position 5 feet from the bottom to the top of the camera (as shown)\n\nIf you have questions or any problems, please contact the board as soon as possible (before the deadline) so we can assist you.",
    }),
  ],
};

const elevatorOption = (n: number, title: string, text: string, wood: string, direction: string, files: [string, string]) =>
  option(title, {
    eyebrow: `Option ${n}`,
    text,
    chips: [wood, `${direction} Panels`, "Gallery Lights", "Black Floors"],
    images: files.map((f) => image(f, "cover", `${title} elevator interior`)),
  });

const elevator: Rework = {
  slug: "elevator-interiors",
  blocks: [
    options({
      columns: 3,
      options: [
        elevatorOption(1, "Metallic Border", "vertical panels and wide boarder", "Fox Teak Wood", "Vertical", ["37f7f6da-312e-4f9c-8039-016ab69b3fad", "ef99b133-98ad-410f-b588-8a9289d474bb"]),
        elevatorOption(2, "Hotel Chic Dark", "horizontal panels - make it look bigger", "Smokey Wood", "Horizontal", ["c32894e7-9958-4747-9973-793425d45bd4", "910771af-2507-4260-be6f-45b3e97c454d"]),
        elevatorOption(3, "Hotel Chic Neutral", "horizontal panels - make it look bigger", "Fox Teak Wood", "Horizontal", ["40ae1108-66ac-4558-ad6c-177a7c133be3", "5452fdd8-b42d-43e2-ba63-c3dd9f4375d7"]),
      ],
      vote: vote("1033 Lenox Elevator Interior Vote", "2025-08-07T23:59:00-04:00", "1. View the 3 options below\n2. Select your option\n3. Submit your vote by email to the board."),
    }),
  ],
};

const floors: Rework = {
  slug: "exterior-floor-colors",
  cover: "d5ceaa72-63ca-44fe-abc7-ef38a76e15d4",
  blocks: [
    options({
      ...head("", "", "", "Color samples in walkway are shown above."),
      columns: 2,
      options: [
        option("Bluestone", { eyebrow: "Option 1", images: [image("4d4036a1-a449-47e9-bf30-78562f1b235a", "cover", "Bluestone floor")] }),
        option("Dark Slate", { eyebrow: "Option 2", images: [image("dccfb63c-e9d5-45c6-8ebf-c03c41ae970f", "cover", "Dark slate floor")] }),
      ],
      vote: vote("1033 Lenox Floor Color Vote", "2024-12-17T23:59:00-05:00"),
    }),
  ],
};

// ── Access control ──────────────────────────────────────────────────────────
const PDFS: Array<[file: string, title: string]> = [
  ["4d3b8941-86ce-4e66-b363-814369ecf7f5", "UniFi proposal: Door Intercom and Access Control (8/2025)"],
  ["1ac95363-f78a-442f-b76b-719242771aef", "Swiftlane proposal: Intercom Only"],
  ["bfe9fc3a-2a1e-4aa9-851c-dda04b15d39e", "Amazon Key proposal: Documentation for Your Key"],
  ["b6fd998a-045d-4c8c-9708-dcc1d437f8fb", "Teleco proposal: Paxton10 Access Control (8/2025)"],
];

const SYSTEMS = ["UniFi G3", "Swiftlane", "Amazon Key"];
type Tone = "none" | "good" | "warn" | "bad";
type Cell = [string, Tone?];
const row = (label: string, ...cells: Cell[]) => ({ label, cells: cells.map(([text, tone = "none"]) => ({ text, tone })) });
const stat = (value: string, label: string) => ({ value, label });

const access = (folderId: string): Rework => ({
  slug: "access-control",
  blocks: [
    options({
      ...head("", "", "", "There was a fourth proposal from Teleco featuring a Paxton system. This was removed from consideration due to the cost."),
      columns: 3,
      options: [
        option("UniFi", {
          images: [image("0fc7187b-6e83-48e0-b3e3-45fdcf1bfca6", "contain", "UniFi"), image("ef8d28d1-7ad6-47ec-9e7a-4373ad9cb9d7", "contain", "UniFi")],
          links: [link("UniFi G3 Intercom", "https://ui.com/physical-security/door-access/intercoms")],
        }),
        option("Swiftlane", {
          images: [image("aefbb2a4-cc01-460d-a79b-2a627e80df38", "contain", "Swiftlane"), image("9e63d591-d814-439a-b68f-a9de7945c979", "contain", "Swiftlane")],
          links: [link("Swiftreader X intercom", "https://swiftlane.com/video-intercom/")],
        }),
        option("Amazon Key", {
          images: [image("f2db37c1-82cb-48c7-b3cd-162fcfbc120b", "contain", "Amazon Key"), image("dcb739e1-93bd-4fea-b187-9e9d3263f987", "contain", "Amazon Key")],
          links: [link("Amazon Key", "https://www.amazon.com/b/node=207294570011")],
        }),
      ],
    }),
    info({
      ...head("01", "Summary", "Executive Summary"),
      columns: 3,
      items: items([
        ["📱 Your requirements", "· Mobile app for tenants\n· Facial recognition access (Swiftlane offers per-user)\n· Cloud management for admins\n· Video intercom functionality"],
        ["✅ Key findings", "· Swiftlane offers facial recognition via per-user model\n· Amazon Key relies on Linear panel for other access control features\n· UniFi most cost-effective with no monthly fees\n· UniFi & Swiftlane save $40/month - no phone line required"],
        ["⚠️ Considerations", "· UniFi & Amazon: No facial recognition available\n· Amazon can grant 3rd-party access\n· Amazon Key owns user data\n· Amazon retains 100% ownership of all equipment"],
      ]),
    }),
    compare({
      ...head("02", "Requirements", "Requirements Compliance"),
      columns: SYSTEMS,
      rows: [
        row("Mobile App for Tenants", ["Basic UniFi Identity", "warn"], ["Comprehensive", "good"], ["Ring App Only", "warn"]),
        row("Facial Recognition", ["None", "bad"], ["Available - $21.99/year per user", "good"], ["None", "bad"]),
        row("Cloud Management", ["Professional", "good"], ["Enterprise", "good"], ["Ring Dashboard", "warn"]),
        row("Security Concerns", ["Enterprise Grade", "good"], ["Enterprise Grade", "good"], ["Documented Vulnerabilities", "bad"]),
      ],
    }),
    compare({
      ...head("03", "Costs", "Cost Breakdown", "Cumulative cost comparison."),
      columns: SYSTEMS,
      rows: [
        row("1 year", ["$4,875"], ["$4,198"], ["$3,260"]),
        row("3 years", ["$4,875"], ["$4,822"], ["$5,180"]),
        row("5 years", ["$4,875"], ["$5,410"], ["$7,100"]),
      ],
      footnote: "Swiftlane totals include its commitment discount: 5% (annual), 10% (3-year), 15% (5-year) on the $30/month base rate. Amazon Key totals include the $40/month phone line.",
    }),
    content({
      layout: "text-image",
      ...head("04", "One-time only", "UniFi System", "One-time costs\nHardware + Installation: $4,875\n\nOngoing costs\nMonthly fees: $0\nAnnual recurring: $0\nPhone line required: No\nMonthly savings: $40 (no phone line)\n\nNote: No ongoing costs, but system may become outdated and require updates in 1-2 years"),
    }),
    content({
      layout: "text-image",
      ...head("05", "Facial recognition", "Swiftlane", "One-time costs\nHardware: $2,350\nInstallation: $1,500\n\nOngoing costs\nBase monthly cost: $30\nWith 15% (5-year) discount: $26\nPhone line required: No\nMonthly savings: $40 (no phone line)\nFacial Recognition: $21.99/year per resident\n\nSwiftlane is the ONLY system offering facial recognition. With their innovative per-resident model, tenants who want facial recognition can pay $21.99/year individually, making it budget-friendly and optional for residents.\n\nComplete video intercom solution: Full-screen video calls, Face/Mobile/PIN/Voice unlock options, IK10 vandal resistance with replacement insurance, cellular internet fallback, property management integrations, real-time monitoring, and comprehensive delivery management for UPS/FedEx/Amazon with PIN generation and photo logging."),
    }),
    content({
      layout: "text-image",
      ...head("06", "Linear integration", "Amazon Key", "One-time costs\nActivation Fees: $800\nInstallation + New Linear Panel: $1,500\n\nOngoing costs\nMonthly subscription: $40\nPhone line monthly: $40\nTotal monthly: $80\n\nAmazon Key Virtual Key + Intercom Boost relies on Linear access panel as an add-on. However, requires maintaining existing phone line infrastructure at $40/month."),
    }),
    content({
      layout: "text-image",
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
      layout: "text-image",
      title: "Amazon Key security concerns",
      body: "Amazon Key has documented security vulnerabilities including AWS cloud service exploits and data privacy concerns. Consider security implications for building access control.\n\nDocumented vulnerabilities\n· AWS Cloud Service Exploits: Multiple CVE reports in 2024-2025\n· Buffer Overflow Issues: Client VPN vulnerabilities allowing elevated privileges\n· Data Privacy Concerns: All resident data stored within Amazon ecosystem\n· Limited Control: Property managers have minimal data visibility\n\nService limitations\n· Amazon-Centric Design: Optimized primarily for Amazon deliveries\n· Ring App Dependency: Requires residents to use Amazon's Ring app\n· Limited Integration: Poor compatibility with third-party property management systems\n· Ongoing Costs: Subscription + phone line = $80/month total",
    }),
    content({
      layout: "text-image",
      title: "Recommendation & next steps",
      body: "Swiftlane: facial recognition & security leader. Swiftlane's innovative per-user facial recognition model allows residents to opt-in individually, plus offers the highest security features including IK10 vandal resistance and loiter monitoring.\n\nSwiftlane advantages\n· Only facial recognition option\n· IK10 vandal-resistant rating\n· Loiter monitoring with AI alerts\n· Unlimited cloud video storage\n· No phone line required (saves $40/month)\n· 15% discount for 5-year commitment",
    }),
    info({
      continues: true,
      columns: 3,
      items: items([
        ["Choose Swiftlane if", "· Facial recognition is important to you\n· You want the highest security features\n· You want the lowest subscription plan\n· You want to eliminate phone line costs\n· Advanced video monitoring is needed"],
        ["Choose UniFi if", "· Budget is the primary concern\n· You prefer one-time payment\n· Basic intercom features are sufficient\n· You want enterprise-grade security\n· No ongoing monthly fees preferred"],
        ["Choose Amazon Key if", "· You want to keep anitquated Linear system\n· Budget allows for higher monthly costs\n· Ring app convenience appeals to residents\n· You can accept ongoing phone line costs\n· Security/privacy trade-offs are acceptable"],
      ]),
    }),
    compare({
      title: "Detailed feature comparison",
      columns: SYSTEMS,
      rows: [
        row("Real-Time Monitoring", ["Basic activity logs"], ["Full real-time monitoring & alerts", "good"], ["Ring app notifications only", "warn"]),
        row("Delivery Management", ["Manual access only", "warn"], ["UPS/FedEx/Amazon PIN generation + photo logging", "good"], ["Amazon deliveries only", "warn"]),
        row("Facial Recognition", ["Not available", "bad"], ["$21.99/year per user", "good"], ["Not available", "bad"]),
        row("Security Features", ["Standard security"], ["IK10 + insurance, cellular fallback, loiter monitoring", "good"], ["Known vulnerabilities", "bad"]),
        row("Access Methods", ["Mobile app, cards"], ["Face, Mobile, PIN, Voice, Landline", "good"], ["Ring app, codes"]),
        row("Installation Type", ["Wired (PoE)"], ["Wireless/Wired + cellular backup"], ["Relies on Linear"]),
        row("Monthly Costs", ["No ongoing fees", "good"], ["$26/month (with discount)"], ["$120/month (includes phone line)", "bad"]),
        row("Equipment", ["100% Ownership", "good"], ["100% Ownership", "good"], ["Amazon retains owndership", "bad"]),
        row("Data Safety", ["Encrypted transmission", "good"], ["Enterprise-grade security", "good"], ["Amazon owns all user data", "bad"]),
        row("3rd Party Access", ["Control all access", "good"], ["Control all access", "good"], ["Amazon can authorize access; we are responsible", "bad"]),
      ],
    }),
    block("documents", { heading: "Proposals", folderId, categoryId: null, limit: 4 }),
  ],
});

// ── Run ─────────────────────────────────────────────────────────────────────
/** Everything sent must come back from the normalizer as it was. */
function lost(sent: any, got: any, path: string): string | null {
  if (sent === null || typeof sent !== "object") return sent === got || (sent === "" && got === undefined) ? null : path;
  if (Array.isArray(sent) && (!Array.isArray(got) || got.length !== sent.length)) return path;
  for (const [k, v] of Object.entries(sent)) {
    const bad = lost(v, got?.[k], `${path}.${k}`);
    if (bad) return bad;
  }
  return null;
}

const canonical = (v: any): string =>
  JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));

function prepare(page: Rework) {
  const raw = page.blocks.map((b, i) => ({ ...b, id: `${page.slug}-r${i + 1}` }));
  const { blocks, dropped } = normalizePageBlocksWithReport(raw, { visibility: "members" });
  const body = checkPageBody(raw, "members");
  if (!body.ok) throw new Error(`${page.slug}: ${body.reason}`);
  if (Object.values(dropped).some((n) => n > 0)) throw new Error(`${page.slug}: dropped ${JSON.stringify(dropped)}`);
  const bad = lost(raw, blocks, page.slug);
  if (bad) throw new Error(`Normalizer altered ${bad}`);
  if (canonical(normalizePageBlocksWithReport(blocks, { visibility: "members" }).blocks) !== canonical(blocks)) throw new Error(`${page.slug}: not stable`);
  if (page.intro !== undefined && !checkPageIntro(page.intro).ok) throw new Error(`${page.slug}: intro refused`);
  return blocks;
}

/** Documents › Access control: the four PDFs as draft documents (nothing is published, nobody is told). */
async function placeProposals(lines: string[]): Promise<string> {
  const org = await getOrg();
  const folder = await orgFolder(org, "Documents", "Access control");
  let bytes = 0;
  for (const [file, title] of PDFS) {
    const had = (await tgt(`/files?fields=id&filter=${encodeURIComponent(JSON.stringify({ id: { _eq: file } }))}`))?.data?.length;
    if (!(await copyFile(file, folder, "proposal PDFs"))) throw new Error(`Legacy PDF ${file} not found`);
    if (!had && !DRY) bytes += Number((await tgt(`/files/${file}?fields=filesize`))?.data?.filesize) || 0;
    if (await findOne("hoa_documents", { organization: { _eq: org.id }, file: { _eq: file } })) continue;
    if (!DRY) await tgt(`/items/hoa_documents`, { method: "POST", body: JSON.stringify({ organization: org.id, title, file, folder, status: "draft" }) });
    lines.push(`- document "${title}": ${DRY ? "would create" : "created"} (draft)`);
  }
  if (bytes) {
    const used = Number((await tgt(`/items/hoa_organizations/${org.id}?fields=storage_used_bytes`))?.data?.storage_used_bytes) || 0;
    await tgt(`/items/hoa_organizations/${org.id}`, { method: "PATCH", body: JSON.stringify({ storage_used_bytes: used + bytes }) });
  }
  return folder;
}

async function main() {
  console.log(`\n📄 1033 Lenox pages rework${DRY ? "  (DRY RUN — no writes)" : ""}`);
  const pages = [welcome, volunteer, budget, lockers, paint, doors, doorbells, elevator, floors];
  const lines: string[] = [];
  // Validate everything before any write; the folder id only has to be a uuid here.
  [...pages, access(dryUuid("directus_folders", "validate"))].forEach(prepare);

  const org = await getOrg();
  const existing = await readTarget("hoa_pages", { organization: { _eq: org.id } }, "id,slug,status,intro,cover,blocks");
  pages.push(access(await placeProposals(lines)));

  const writes: Array<{ id: string; slug: string; body: Record<string, unknown>; old: unknown }> = [];
  for (const page of pages) {
    const row = existing.find((p) => p.slug === page.slug);
    if (!row) throw new Error(`${page.slug}: no such page`);
    if (row.status !== "draft") throw new Error(`${page.slug}: status is ${row.status}; only drafts are reworked`);
    const blocks = prepare(page);
    const cover = typeof row.cover === "object" ? row.cover?.id : row.cover;
    const had = [...pageBlockFileIds(row.blocks ?? []), ...(cover ? [cover] : [])];
    const has = new Set([...pageBlockFileIds(blocks), page.cover ?? cover]);
    const gone = had.filter((id) => !has.has(id));
    if (gone.length) throw new Error(`${page.slug}: images no longer named: ${gone.join(", ")}`);
    // Every image was already on the draft (checked above for loss); a new one would need the page mark.
    const added = [...has].filter((id) => id && !had.includes(id));
    if (added.length) throw new Error(`${page.slug}: new images: ${added.join(", ")}`);
    for (const id of has) {
      const file = id ? (await tgt(`/files/${id}?fields=description`))?.data : null;
      if (file && file.description !== RECORD_FILE_MARKS.page) lines.push(`- note: ${page.slug} image ${id} has no page mark (${file.description ?? "none"}); left as it was`);
    }
    const body: Record<string, unknown> = {};
    if (canonical(row.blocks) !== canonical(blocks)) body.blocks = blocks;
    if (page.intro !== undefined && row.intro !== page.intro) body.intro = page.intro;
    if (page.cover && cover !== page.cover) body.cover = page.cover;
    const changed = Object.keys(body);
    lines.push(`- ${page.slug}: ${changed.length ? `${DRY ? "would update" : "updated"} ${changed.join(", ")} (${blocks.map((b) => b.type).join(", ")})` : "unchanged"}`);
    if (changed.length) writes.push({ id: row.id, slug: page.slug, body, old: { intro: row.intro, cover, blocks: row.blocks } });
  }

  console.log(lines.join("\n"));
  if (DRY || !writes.length) return;
  appendLog(
    "pages-rework",
    `\n## ${new Date().toISOString()}\n${lines.join("\n")}\n\n### Before\n${writes.map((w) => `#### ${w.slug}\n\`\`\`json\n${JSON.stringify(w.old)}\n\`\`\``).join("\n")}`,
  );
  for (const w of writes) await tgt(`/items/hoa_pages/${w.id}`, { method: "PATCH", body: JSON.stringify(w.body) });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
