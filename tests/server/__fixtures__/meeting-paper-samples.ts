/**
 * Sample meeting papers for the PDF layout tests and for looking at drawn pages
 * (docs/plan-meeting-papers.md §0 and §6): the sample agenda, a nested agenda,
 * and minutes of about three pages with all four callouts.
 */
import { normalizeBlocks, type PaperBlock } from "#core/shared/meetings/paper/blocks";
import type { PaperLayoutAttendee, PaperLayoutMeeting } from "#core/shared/meetings/paper/layout";

let n = 0;
const ids = () => `s${++n}`;
export const blocksOf = (raw: unknown[]): PaperBlock[] => normalizeBlocks(raw, { newId: ids });

const item = (text: string, extra: Record<string, unknown> = {}, children: unknown[] = []) => ({ type: "item", text, children, ...extra });

export const MEETING: PaperLayoutMeeting = {
  title: "Board of Directors Meeting",
  meeting_date: "2027-01-14T19:00:00-05:00",
  end_date: "2027-01-14T20:30:00-05:00",
  location: "Clubhouse, 1033 Lenox Ave",
  virtual_url: "https://zoom.us/j/84213005512?pwd=Qm9hcmRSb29t",
};

/** The sample agenda of plan §0, with the Reserves presentation's presenter and sub-items of §6. */
export const sampleAgenda = () =>
  blocksOf([
    item("Call to order"),
    item("Review and approval of past minutes"),
    item("Election of officers"),
    item("Reserves presentation", { presenter: "Dana K.", minutes: 20 }, [item("Study findings"), item("Funding options")]),
    item("Adjournment"),
  ]);

/** Sections, three levels, a note, a paragraph and a figures callout: an agenda that is not plain. */
export const nestedAgenda = () =>
  blocksOf([
    { type: "paragraph", text: "Please bring your copy of the draft budget.\nCoffee from 6:30 PM." },
    { type: "section", title: "Opening" },
    item("Call to order", { presenter: "Pat Rivera, President", minutes: 2 }),
    item("Approval of the agenda"),
    { type: "section", title: "Old business" },
    item("Roof replacement, Building C", { presenter: "Lee Park", minutes: 25, note: "Three bids are in the packet. The board will discuss the reserve draw and the payment schedule." }, [
      item("Bid comparison", {}, [item("Northside Roofing"), item("Harlan & Sons"), item("Clearwater Exteriors")]),
      item("Funding", { minutes: 10 }, [item("Reserve draw"), item("Special assessment, if needed")]),
      item("Vote on the contract"),
    ]),
    item("Landscaping contract renewal", { presenter: "Sam Ortiz", minutes: 10 }),
    { type: "section", title: "New business" },
    item("2027 operating budget", { presenter: "Dana K.", minutes: 20 }, [item("Dues increase"), item("Insurance renewal")]),
    { type: "callout", kind: "figures", title: "Where we stand", rows: [{ label: "Operating balance", value: "$48,310" }, { label: "Reserve balance", value: "$212,400" }, { label: "Dues collected, YTD", value: "97.4%" }] },
    item("Adjournment"),
  ]);

export const ATTENDEES: PaperLayoutAttendee[] = [
  { name: "Pat Rivera", attendance: "present", role: "President" },
  { name: "Lee Park", attendance: "present", role: "Treasurer" },
  { name: "Dana Kim", attendance: "present", role: "Secretary" },
  { name: "Sam Ortiz", attendance: "proxy", role: null },
  { name: "Robin Ames", attendance: "excused", role: null },
  { name: "Chris Vega", attendance: "absent", role: null },
];

const LONG = [
  "The president reported that the winter storm on December 28 caused water intrusion in two units of Building C. Both owners were contacted the same day and the management company sent a restoration crew within 24 hours.",
  "Mr. Park noted that the insurance carrier has acknowledged the claim and expects to send an adjuster the week of January 18. The board asked that photographs and the restoration invoices be kept in one folder for the adjuster.",
  "Discussion followed on whether the association should pre-fund the repairs from the operating account while the claim is open. Several members felt this was prudent given the owners' concern about dust and noise; others asked for a cap on what could be advanced before the adjuster visits.",
];

/** Minutes of about three pages: attendance, all four callouts, long paragraphs, nested items. */
export const sampleMinutes = () =>
  blocksOf([
    { type: "section", title: "Call to order" },
    { type: "paragraph", text: "President Rivera called the meeting to order at 7:04 PM. A quorum was present." },
    { type: "section", title: "Approval of past minutes" },
    { type: "paragraph", text: "The minutes of the December 10 meeting were reviewed. No corrections were offered." },
    {
      type: "callout",
      kind: "decisions",
      title: "Minutes of December 10",
      rows: [{ decision: "Approve the minutes of the December 10 meeting as written", movedBy: "Lee Park", seconded: "Dana Kim", result: "passed", tally: "4 to 0" }],
    },
    { type: "section", title: "Roof replacement, Building C" },
    { type: "paragraph", text: LONG[0] },
    item("Bids received", {}, [item("Northside Roofing, $186,400, 25-year warranty"), item("Harlan & Sons, $171,900, 20-year warranty"), item("Clearwater Exteriors, $204,250, 30-year warranty", { note: "Includes gutter replacement." })]),
    { type: "paragraph", text: LONG[1] },
    { type: "paragraph", text: LONG[2] },
    {
      type: "callout",
      kind: "decisions",
      rows: [
        { decision: "Award the Building C roof contract to Harlan & Sons for $171,900, payable from the reserve fund", movedBy: "Lee Park", seconded: "Pat Rivera", result: "passed", tally: "4 to 1" },
        { decision: "Pre-fund emergency repairs up to $15,000 from the operating account pending the insurance claim", movedBy: "Dana Kim", seconded: "Lee Park", result: "passed", tally: "5 to 0" },
        { decision: "Levy a special assessment to cover the roof", movedBy: "Pat Rivera", seconded: "", result: "tabled" },
      ],
    },
    { type: "section", title: "Financial report" },
    { type: "paragraph", text: "Mr. Park presented the November financials. Dues collections remain ahead of plan. The reserve study update will be presented next month." },
    {
      type: "callout",
      kind: "figures",
      title: "As of December 31",
      rows: [
        { label: "Operating balance", value: "$48,310" },
        { label: "Reserve balance", value: "$212,400" },
        { label: "Dues collected, year to date", value: "97.4%" },
        { label: "Delinquent accounts", value: "3 of 112" },
      ],
    },
    { type: "section", title: "Landscaping" },
    { type: "paragraph", text: "The landscaping contract renews on March 1. Mr. Ortiz will collect two competing quotes. " + LONG[2] },
    { type: "callout", kind: "note", title: "Executive session", text: "The board met in executive session from 8:15 PM to 8:40 PM to discuss a delinquent account and a pending legal matter. No votes were taken." },
    {
      type: "callout",
      kind: "actions",
      rows: [
        { action: "Send the Harlan & Sons contract for legal review", owner: "Pat Rivera", due: "Jan 21" },
        { action: "Collect two landscaping quotes", owner: "Sam Ortiz", due: "Feb 4" },
        { action: "Photograph and file the Building C water damage", owner: "Management company", due: "Jan 18" },
        { action: "Draft the owner letter about construction noise and parking", owner: "Dana Kim", due: "Jan 28" },
      ],
    },
    { type: "section", title: "Adjournment" },
    { type: "paragraph", text: "There being no further business, the meeting was adjourned at 8:52 PM." },
  ]);
