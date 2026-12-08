/**
 * 1033 Lenox final migration, package M3b: six of the written pages as drafts
 * (docs/spec-1033-final-migration.md §5). Wording is the legacy site's own
 * (`~/Sites/1033/1033/pages/*.vue`); links, forms and vote panels become text.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/pages-a.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/pages-a.ts
 */
import { BOARD_EMAIL, content, faq, feature, img, runPages, vote, type PageSpec } from "../lib/migrate-1033-pages";

const intro: PageSpec = {
  slug: "intro",
  title: "1033 Lenox",
  visibility: "public",
  blocks: [
    content({
      layout: "image-below",
      body: "Experience the epitome of residential Miami Beach at 1033 Lenox, a boutique condominium building nestled in the heart of Miami Beach's vibrant Flamingo Park neighborhood. With only 28 one-bedroom apartments, each featuring an oversized balcony, 1033 Lenox offers a private and professional living experience designed for discerning individuals who value quality and exclusivity.",
      images: [img("bda84bff-e6e1-4bfb-ac82-f44a999d7073")],
    }),
    content({
      title: "Prime Location",
      body: "1033 Lenox is perfectly situated to access the best of Miami Beach. Just one block away, you'll find Whole Foods Market. One block the other way is Flamingo Park, featuring an array of recreational facilities including an outdoor gym, pool, track and field, basketball and racquetball courts, tennis courts, and a soon-to-open butterfly garden. Enjoy the luxury of a walkable neighborhood that caters to the active lifestyle.",
    }),
    content({
      title: "Exclusive Amenities",
      feature_style: "tiles",
      feature_columns: 4,
      features: [
        "Oversized Balconies",
        "Elevator",
        "Courtyard",
        "Security System",
        "Access Control",
        "Assigned Parking",
        "Laundry Facility",
        "Individual Storage",
        "Network",
        "Bike Storage",
      ].map((t) => feature(t)),
    }),
    content({
      title: "Proposed",
      feature_style: "tiles",
      features: [feature("Coworking Space"), feature("Exercise Room")],
    }),
  ],
};

const welcome: PageSpec = {
  slug: "welcome",
  title: "Welcome Home",
  intro: "Miami Beach · Flamingo Park. The Smart Life in South Beach.",
  visibility: "members",
  blocks: [
    content({
      layout: "image-below",
      title: "Welcome to 1033 Lenox",
      body: "We are a 28-unit boutique residence in the heart of Miami Beach's Flamingo Park neighborhood. We're glad to have you as part of our community.\n\nThis page contains important information about your unit, building rules, and community resources. Please review it carefully and keep it for your records.",
      images: [img("48693e40-9f54-45e7-83cb-3c537b7effda")],
    }),
    content({
      eyebrow: "First Floor",
      title: "Building Amenities",
      body: "Our building has several shared spaces on the first floor.",
      feature_style: "cards",
      features: [
        feature("Room 104", "Trash & Recycling Room"),
        feature("Room 103", "Laundry Room"),
        feature("Room 102", "Storage (not currently open — stay tuned)"),
        feature("Room 101", "Clubhouse (board meetings — under development)"),
      ],
    }),
    content({
      eyebrow: "Amenities",
      title: "Laundry Room",
      body: [
        "Access Code: 2501#",
        "Wash Connect App\nOur laundry machines operate through the Wash Connect app. Download it from the App Store or Google Play, create an account, and add a payment method. You'll be able to start and pay for machines directly from your phone.",
        "We ask that you please wipe down the machines after each use.",
        "Download for iPhone: https://apps.apple.com/us/app/wash-connect/id1469627109\nDownload for Android: https://play.google.com/store/apps/details?id=com.wash.connect&hl=en_US\nWash Connect Help Center: https://www.wash.com/wash-connect-help/",
        "The laundromat is for Lenox Plaza residents only. Please do not share the access code with anyone who does not live at the property.",
        "Additional Guidelines:\n· Keep washer doors open when not in use\n· Close the entrance door when finished",
        "All laundry room activities are monitored by 24-hour video camera.",
      ].join("\n\n"),
    }),
    content({
      eyebrow: "Building Operations",
      title: "Trash & Recycling",
      body: [
        "The trash room is under 24-hour video surveillance.",
        "Access Code: 2501#",
        "Trash\n· All trash must be placed in the large dumpster — lids must remain down at all times\n· Pickup schedule: Monday, Wednesday, and Friday\n· At no time should trash be placed outside the bin in the trash room",
        "Recycling\n· All recycling boxes must be broken down and placed in the recycling bin\n· If the recycle bin is full, place items in the trash bin\n· At no time should recycled items be left outside of the bins",
        "Large Item Disposal\n· Large items (furniture, appliances, etc.) are NOT to be disposed in the trash room or bin\n· Residents are responsible for disposing of large items at the city dump\n· Every 1st weekend of each month: drop off large items at the city dumpster at 140 MacArthur Causeway",
        "Miami Beach Sanitation Department: https://www.miamibeachfl.gov/city-hall/public-works/sanitation-division/",
      ].join("\n\n"),
    }),
    content({
      layout: "text-image",
      eyebrow: "Parking",
      title: "Garage & Parking",
      body: "There is one parking space per unit. Please keep the following rules in mind:\n\n· All vehicles must be registered with the board\n· Work vans and motorcycles are not allowed in the garage\n· No mechanical work on vehicles in the garage\n· Parking spots must be kept clean\n· No storage of objects or items in the garage",
      images: [img("81a4cf9a-88cc-4215-9d21-5a82e91ab276", { fit: "contain", caption_title: "Parking Map" })],
    }),
    content({
      eyebrow: "Street Parking",
      title: "Zone 2 Resident Parking",
      body: "As a Miami Beach resident, you can apply for a discounted resident parking permit that gives you significant savings on metered street parking throughout Zone 2.\n\nResident Parking Discounts Info: https://www.miamibeachfl.gov/city-hall/parking/residents-only/resident-parking-discounts/\nApply Online for Resident Permit: https://cmb.my.site.com/permit/s/",
      callout: {
        eyebrow: "Neighborly Tip",
        body: "ZONE 2 on the beach is the most extensive — so if you want to go to Lincoln Rd you can park pretty close, or Ocean Drive. And when you pay for ParkMobile it is a fraction of the price.",
      },
    }),
    faq("Rules & Regulations", [
      ["Unit Usage", "· Maximum of 2 persons per unit (2 adults, or 1 adult and a child)\n· Units may not be used for commercial work where patrons visit"],
      ["Pets", "· One pet per unit allowed\n· All pets must have proper documentation and be approved by the board\n· Pets must be leashed at all times and may not use the premises as a bathroom"],
      ["Balcony", "· No decorations on walls or ceilings\n· No storage containers on the balcony\n· Furniture must not be taller than the railing\n· No hanging items over the balcony railings — this is a violation"],
      ["Rentals & Short-Term", "· All tenants must go through the approval process with required documentation\n· Absolutely no Airbnb or short-term rentals"],
      ["Bikes", "· Maximum of 2 bikes per unit on the bike racks"],
    ]),
    content({
      layout: "text-image",
      eyebrow: "Security",
      title: "Swiftlane Access Control",
      body: "1033 Lenox uses Swiftlane — a facial recognition and mobile access system — for building entry. You will receive an email invitation from verification@swiftlane.com to set up your account.\n\nWorkspace: 1033lenox\n\nQuick Setup\n1. Download the Swiftlane app from the App Store or Google Play\n2. Enter workspace: 1033lenox\n3. Enter the email from your invite\n4. Check your email for the verification code\n5. Enter the code and accept terms\n6. Optionally set up Face ID and enable Bluetooth\n\nFacial recognition and visitor passes include a free 30-day trial. After that, the optional subscription is $21.99/year per user. PIN and mobile app access are always free.\n\nFull Setup Guide & Downloads: https://www.1033lenox.com/announcements/email/swiftlane-onboarding-guide",
      images: [img("6f5f0c1f-1b7f-45ea-9f79-f4c763a7bbbd", { fit: "contain" })],
    }),
    content({
      eyebrow: "Getting Started",
      title: "Getting Connected",
      feature_style: "cards",
      features: [
        feature("WiFi", "You can contact Verizon or Breezeline for your personal WiFi connection."),
        feature("WhatsApp Group", "You will be added to our building's WhatsApp group, which we use for important updates, announcements, and community communication. Please keep an eye out for your invitation."),
        feature("You're in the System", "Your information has been entered into our building management system, so you're all set from an administrative standpoint. You will receive emails with community updates, announcements, and more."),
        feature("Stay in Touch", "The Board is here to help. If you ever have questions, concerns, or need assistance with anything related to the building, please don't hesitate to reach out to us directly."),
      ],
      callout: {
        eyebrow: "Questions?",
        body: `For any questions, concerns, or to update your information, please contact management: ${BOARD_EMAIL} · 786.395.3049\n\nSincerely,\nLenox Plaza Association Board of Directors\n\nCamila Hoffman, President\nAlejandro Salinas, Vice-President\nPeter Wyatt, Secretary\nNenad Rakita, Treasurer\nNidia Cortes, Board Member`,
      },
    }),
  ],
};

const volunteer: PageSpec = {
  slug: "volunteer",
  title: "Volunteer",
  visibility: "members",
  blocks: [
    content({
      title: "Volunteer",
      body: "Volunteer at 1033 Lenox. Choose a category:",
      feature_style: "cards",
      feature_columns: 3,
      features: [feature("Landscape 🪴🌴"), feature("Cleaning 🧹🧽"), feature("Anything ✨")],
      callout: { body: "Open Requests in the menu and send a new request." },
    }),
  ],
};

const budget: PageSpec = {
  slug: "budget-surplus-2024",
  title: "2024 Surplus Vote",
  visibility: "members",
  blocks: [
    content({
      body: "As outlined in our Feb 4th, 2025 meeting and discussed in our Feb 24th, 2025 meeting, there is a surplus of $900 per unit from the 2024 budget. In the Feb 24th, 2025 meeting, it was explained that owners will be able to vote on how they want to utilize this $900.\n\nPlease note that your vote is due by: Tuesday March 4th, 2025 at 11:59PM EST.\n\nPlease note a non-vote or late vote defaults to Option 1 (40YR Balance).",
      feature_style: "cards",
      feature_columns: 3,
      features: [
        feature("Option 1: 40YR Balance", "Credit towards my 40YR account balance."),
        feature("Option 2: HOA Dues", "Credit towards my Q2 HOA dues."),
        feature("Option 3: Reserves", "Use towards reserves (please note unless 75% of owners decide on reserves, your vote will be moved to DEFAULT option (#1)."),
      ],
    }),
    vote("Submit Your Vote", "1033 Lenox 2024 Budget Surplus Vote: <your option>", "The deadline, Tuesday March 4th, 2025, has passed."),
  ],
};

const DEADLINE = "Monday September 28th, 2026 at 11:59PM EST";

const lockers: PageSpec = {
  slug: "storage-lockers",
  title: "Storage Room Lockers",
  intro: "Community Vote",
  visibility: "members",
  blocks: [
    content({
      title: "Why the room needs a system",
      body: `Our storage room is an asset. It's time to reopen it — but let's work together to get it done right. We're asking every owner to review the proposal: lockers that keep the room organized, your belongings secure, and the setup fair to all. Installation would be funded by a one-time assessment of about $320 per unit that includes tax, shipping and installation.\n\nPlease note that your vote is due by: ${DEADLINE}.\n\nPhotos from a past clean-out show what builds up in a shared room with no assigned space.`,
      feature_style: "cards",
      features: [
        feature("No assigned space", "The room is shared with no record of what belongs to whom, so a few items can take over space meant for everyone."),
        feature("Floor markings only go so far", "We tried outlined floor spaces for all 28 units. Without walls or doors, items drifted beyond their spaces and were hard to keep in place."),
        feature("Unclaimed items and safety", "Past clean-outs turned up broken bikes, old furniture, a toilet, chemicals, and even a car transmission. Unclaimed items are a fire, pest, and liability concern for every owner."),
        feature("Nothing is secure", "Anything stored today is open to anyone with access to the room, so many residents choose not to use it at all."),
        feature("Secure & private", "Every unit gets its own lockable, see-through wire locker. Only you have the key."),
        feature("Fair to all 28 units", "The same space for every apartment - no first-come, first-served, no one spilling into your area."),
        feature("Room for beach life", "Beach chairs, a cooler, luggage, tools, holiday decorations - out of your one-bedroom and into storage."),
        feature("Adds value", "After major investment into our building, dedicated storage is an amenity buyers and renters in Miami Beach look for."),
      ],
    }),
    content({
      layout: "image-grid",
      title: "The proposal",
      body: "Replace the open floor with 14 double-stacked wire storage lockers - 28 lockers total, one assigned to each unit.\n\nThe locker\nA commercial-grade Uline wire double locker: a 36″ × 36″ footprint, 90″ tall, split into two separately locking 45″ compartments. Each unit gets one compartment - room for a shop vac, bins, luggage or beach gear. The open mesh keeps air moving and lets anyone see at a glance that nothing hazardous is being stored.",
      images: [
        img("fc12d1b5-7ad5-4566-bfcf-18a84c79eb82", { fit: "contain", caption_title: "The locker" }),
        img("b2a911c2-ed65-4698-81c9-4616138e209e", { fit: "contain", caption_title: "Concept rendering for reference." }),
      ],
      // Cost figures as tiles: the renderer shows `stats` only in the stats layout.
      feature_style: "tiles",
      feature_columns: 4,
      features: [
        feature("28", "Units, one locker each"),
        feature("36″ × 36″ × 45″", "Locker size (W × D × H)"),
        feature("~34 cu ft", "Storage per unit"),
        feature("~$320", "One-time assessment per unit*"),
      ],
      tagline: "*Estimate includes $30-$35 per unit for installation. The final assessment amount will be confirmed before ordering.",
    }),
    content({
      title: "Layout options",
      body: "The room is 18′ 4″ wide by 17′ 6″ long. Both layouts fit all 28 lockers with clear aisles; the board will choose the final arrangement with the installer.",
      feature_style: "cards",
      feature_columns: 3,
      features: [
        feature("Layout A: Perimeter", "Lockers line the walls of the room. 14 footprints × 2 stacked lockers = 28 lockers."),
        feature("Layout B: Center island", "Lockers along the two side walls and in an island in the middle. 14 footprints × 2 stacked lockers = 28 lockers."),
        feature("Building wall storage", "Layout B also keeps a strip of one wall for building storage."),
      ],
    }),
    content({
      layout: "gallery",
      title: "Before",
      images: [
        img("bb172d1b-1aed-49ab-9765-6661751dfe27", { caption_title: "A car transmission, carried out of the storage room" }),
        img("ba49c187-9f4c-40b3-a49d-be872f1aba0f", { caption_title: "Chairs, bins, furniture and bags piled wall to wall" }),
        img("30b08aed-9903-4e5d-9ca6-23697323bd85", { caption_title: "Bikes, lamps, rugs and boxes stacked to the pipes" }),
        img("60e91496-6e56-4059-8443-fd516494f6ad", { caption_title: "A toilet and chemical jugs buried in the pile" }),
        img("c7c3e98f-03a2-43d4-b15c-d7e104f5c976", { caption_title: "Unmarked boxes, paint cans and trash bags" }),
        img("18d0799f-fba0-4a0e-967d-1e2b78f1be8c", { caption_title: "Tangled bikes and water-damaged boxes" }),
      ],
    }),
    content({
      title: "Vote YES or NO",
      feature_style: "cards",
      features: [
        feature("Yes - Install Lockers", "Install 14 double storage lockers, one secure locker for every unit. Paid through a one-time assessment of about $320 per unit, including installation."),
        feature("No - Divide Without Lockers", "Divide the room into marked floor spaces for each unit, with no lockers or doors. No locker assessment."),
      ],
      callout: {
        eyebrow: "How to vote",
        body: `To vote, email ${BOARD_EMAIL} with the subject "1033 Lenox Storage Locker Vote: YES - Unit <your unit>" or "1033 Lenox Storage Locker Vote: NO - Unit <your unit>". Units are 201-214 and 301-314.\n\nYou can also reply to the announcement email with your vote. Questions or problems? Contact the board before the deadline so we can help.\n\nThe deadline, ${DEADLINE}, has passed.`,
      },
    }),
  ],
};

const security: PageSpec = {
  slug: "security",
  title: "Access Control",
  visibility: "members",
  blocks: [
    content({ title: "Access Control", body: "Building entry at 1033 Lenox: access activity and the resident directory." }),
    content({ title: "Where it lives now", body: "Open Security in the menu." }),
  ],
};

runPages("a", [intro, welcome, volunteer, budget, lockers, security]).catch((e) => {
  console.error(e);
  process.exit(1);
});
