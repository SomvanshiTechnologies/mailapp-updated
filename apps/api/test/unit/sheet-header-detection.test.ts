import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { LEAD_COLUMNS, SERVICE_COLUMNS } from "@mailapp/shared";
import { buildLeadImport, parseSheet } from "../../src/modules/excel/import.js";

type Cell = string | number | null;

async function workbook(sheets: Array<{ name: string; rows: Cell[][] }>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    for (const r of s.rows) ws.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The layout of a real tracking sheet: a title, a legend, group headings, THEN the column headers. */
const BANNERED: Cell[][] = [
  ["Re-outreach: Mon 23 Nov 2026 (41 people we have not properly connected with)", "Number found: 1 · Did not pick up: 27 · Invalid / wrong number: 13"],
  ["Grey = old record from the 7-day campaign (do not edit). Yellow = new record: fill in below.", null],
  ["CONTACT", null, null, null, "OLD RECORD (7-day campaign)"],
  ["#", "Name", "Company", "Email", "1st message"],
  [1, "Contact One", "Acme Pvt Ltd", "one@acme-demo.test", "sms-ed"],
  [2, "Contact Two", "Beta Ltd", "two@beta-demo.test", "sms-ed"],
  [3, "Contact Three", "Gamma LLP", null, "sms-ed"],
];

describe("parseSheet: finding the real header row", () => {
  it("skips a title, a legend and group headings to find the header (the failing real-world layout)", async () => {
    const sheet = await parseSheet(await workbook([{ name: "Re-outreach", rows: BANNERED }]), "leads.xlsx", undefined, LEAD_COLUMNS);
    expect(sheet.headerRow).toBe(4);
    expect(sheet.headers).toEqual(["#", "Name", "Company", "Email", "1st message"]);
    expect(sheet.rows).toHaveLength(3);
    const imp = buildLeadImport(sheet);
    expect(imp.missingRequired).toEqual([]);
    expect(imp.valid).toHaveLength(2); // the row without an email is reported, not silently imported
    expect(imp.invalid).toHaveLength(1);
  });

  it("without column definitions behaves as before: the first non-empty row is the header", async () => {
    const sheet = await parseSheet(await workbook([{ name: "Re-outreach", rows: BANNERED }]), "leads.xlsx");
    expect(sheet.headerRow).toBe(1);
    expect(sheet.headers).toHaveLength(2);
  });

  it("is unchanged for an ordinary sheet whose header is on row 1", async () => {
    const buf = await workbook([{ name: "Leads", rows: [["Email", "First Name", "Company"], ["a@x.test", "A", "X"], ["b@y.test", "B", "Y"]] }]);
    const sheet = await parseSheet(buf, "leads.xlsx", undefined, LEAD_COLUMNS);
    expect(sheet.headerRow).toBe(1);
    expect(sheet.rows).toHaveLength(2);
    expect(buildLeadImport(sheet).missingRequired).toEqual([]);
  });

  it("falls back to the first row when nothing is recognised, so the error still names what is missing", async () => {
    const buf = await workbook([{ name: "Calls", rows: [["Re-outreach list", "Outcome"], ["Contact One", "did not pick up"]] }]);
    const sheet = await parseSheet(buf, "leads.xlsx", undefined, LEAD_COLUMNS);
    expect(sheet.headerRow).toBe(1);
    expect(buildLeadImport(sheet).missingRequired).toEqual(["email"]);
  });

  it("looks past a leading summary worksheet to the one that holds the leads", async () => {
    const buf = await workbook([
      { name: "Summary", rows: [["Totals"], ["Calls made", 41]] },
      { name: "Leads", rows: [["Notes about this list"], ["Email", "Company"], ["a@x.test", "X"]] },
    ]);
    const sheet = await parseSheet(buf, "leads.xlsx", undefined, LEAD_COLUMNS);
    expect(sheet.sheetName).toBe("Leads");
    expect(sheet.headerRow).toBe(2);
    expect(sheet.rows).toHaveLength(1);
  });

  it("prefers the header row that carries the required column over one with only optional matches", async () => {
    const buf = await workbook([
      {
        name: "Leads",
        rows: [
          ["Company", "Website"], // looks like a header but has no email
          ["Email", "Company", "Website", "Job Title"],
          ["a@x.test", "X", "x.test", "CEO"],
        ],
      },
    ]);
    const sheet = await parseSheet(buf, "leads.xlsx", undefined, LEAD_COLUMNS);
    expect(sheet.headerRow).toBe(2);
    expect(buildLeadImport(sheet).missingRequired).toEqual([]);
  });

  it("works for the services import too, which passes its own columns", async () => {
    const buf = await workbook([{ name: "Services", rows: [["Our catalogue"], ["Name", "Description"], ["Alma", "School software"]] }]);
    const sheet = await parseSheet(buf, "services.xlsx", undefined, SERVICE_COLUMNS);
    expect(sheet.headerRow).toBe(2);
    expect(sheet.rows).toEqual([{ Name: "Alma", Description: "School software" }]);
  });

  it("reads a CSV with a banner line the same way", async () => {
    const csv = Buffer.from('Re-outreach list for 23 Nov,\n"Name","Email","Company"\n"One","one@x.test","X"\n');
    const sheet = await parseSheet(csv, "leads.csv", undefined, LEAD_COLUMNS);
    expect(sheet.headerRow).toBe(2);
    expect(sheet.rows).toHaveLength(1);
  });
});
