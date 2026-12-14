/**
 * A small .xlsx writer for tests: PayHOA's blank unit template (its real header
 * row, typos and the note in column Y included) with rows filled in. Built here
 * so no binary file is kept in the repo.
 */
import { deflateRawSync } from "node:zlib";

/** Row 1 of `Unit + Upload + Template (NEW-BLANK) (3).xlsx`, columns A to Y. */
export const PAYHOA_HEADERS = [
  "Unit title/Account Number (if applicable)", "Unit Address One", "Unit Address Two", "Unit Number", "Unit City", "Unit State", "Unit Zip",
  "Owner One Name", "Owner Two Name", "Owner 1 Email", "Owner 2 Email", "Owner 1 Phone", "Owner 2 Phone",
  "Joint Ownership/Trust/Owner 3 Name", "Joint Ownership/Trust/Owner 3 Phone", "Joint Ownership/Trust/Owner 3 Email",
  "Contact Address One", "Contact Address Two", "Contact Address City", "Contract Address State", "Contact Address Zip",
  "Custom Field ", "Custom field", "Custom field",
  "Custom field examples: registration plate numbers, parking spot numbers, storage unit numbers, pet names",
];

/** A date cell: Excel's day number in a date-formatted style. */
export const day = (iso: string) => ({ serial: Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000) });

type Cell = string | number | { serial: number } | undefined;

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const column = (i: number): string => (i >= 26 ? column(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

function zip(files: Array<[string, string]>): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const data = deflateRawSync(Buffer.from(text));
    const size = Buffer.byteLength(text);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(size, 22);
    header.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(size, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    local.push(header, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += header.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

/** One sheet: strings shared, numbers as numbers, `day()` cells date-styled. */
export function xlsx(rows: Cell[][]): Buffer {
  const strings: string[] = [];
  const sheet = rows
    .map((row, r) => {
      const cells = row
        .map((value, c) => {
          const ref = `${column(c)}${r + 1}`;
          if (value === undefined || value === "") return `<c r="${ref}" s="0"/>`;
          if (typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
          if (typeof value === "object") return `<c r="${ref}" s="1"><v>${value.serial}</v></c>`;
          strings.push(value);
          return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  return zip([
    ["xl/workbook.xml", `<workbook ${ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>`],
    ["xl/styles.xml", `<styleSheet ${ns}><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`],
    ["xl/sharedStrings.xml", `<sst ${ns}>${strings.map((s) => `<si><t xml:space="preserve">${escape(s)}</t></si>`).join("")}</sst>`],
    ["xl/worksheets/sheet1.xml", `<worksheet ${ns}><cols><col min="1" max="25" width="12"/></cols><sheetData>${sheet}</sheetData></worksheet>`],
  ]);
}

/** The five homes: co-owners, a two-home owner, a company, a third owner. */
export function payhoaFiveHomes(): Buffer {
  const row = (cells: Record<number, Cell>) => Array.from({ length: 25 }, (_, i) => cells[i]);
  // A account, D unit, H/I names, J/K emails, L phone, N/P third owner, Q-U contact.
  return xlsx([
    PAYHOA_HEADERS,
    row({ 0: "ACCT-101", 3: 101, 7: "Ana Ruiz", 8: "Luis Ruiz", 9: "ana@example.com", 10: "luis@example.com", 11: "305-555-0101", 21: "PLT-9" }),
    row({ 3: 102, 7: "Ortiz, Sam", 9: "sam@example.com" }),
    row({ 3: 103, 7: "Ana Ruiz", 9: "Ana@Example.com" }),
    row({ 3: 104, 7: "Palm Holdings, LLC", 16: "12 Bay Street", 18: "Miami", 19: "FL", 20: 2134 }),
    row({ 3: 105, 7: "Mary Ann Smith", 9: "mary@example.com", 13: "Kim Lee", 15: "kim@example.com" }),
  ]);
}
