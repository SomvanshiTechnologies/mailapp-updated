import { describe, expect, it } from "vitest";
import { buildLeadImport, splitFullName, type ParsedSheet } from "../../src/modules/excel/import.js";

/** The column layout of a real outreach tracker, with made-up people. */
const TRACKER_HEADERS = ["Sr no", "Company", "Designation", "Name", "Number", "Email", "What did we pitch", "Updates"];

function sheet(headers: string[], rows: string[][]): ParsedSheet {
  return { headers, headerRow: 1, sheetName: "Tracker", rows: rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ""]))) };
}

describe("splitFullName", () => {
  it("splits first and last name", () => {
    expect(splitFullName("Priya Sharma")).toEqual({ first: "Priya", last: "Sharma" });
    expect(splitFullName("  Priya   Kumari  Sharma ")).toEqual({ first: "Priya", last: "Kumari Sharma" });
  });
  it("keeps a single word as the first name", () => {
    expect(splitFullName("Priya")).toEqual({ first: "Priya", last: "" });
    expect(splitFullName("")).toEqual({ first: "", last: "" });
  });
  it("drops a leading honorific when a name follows it, but not a lone one", () => {
    expect(splitFullName("Dr. Priya Sharma")).toEqual({ first: "Priya", last: "Sharma" });
    expect(splitFullName("Mr Rahul Verma")).toEqual({ first: "Rahul", last: "Verma" });
    expect(splitFullName("Dr")).toEqual({ first: "Dr", last: "" });
  });
});

describe("lead import from a single Name column", () => {
  const imp = buildLeadImport(
    sheet(TRACKER_HEADERS, [
      ["1", "Acme Insurance Brokers", "Executive Vice President", "Priya Sharma", "9000000001", "priya@acme-demo.test", "Fleet analytics", "Asked to call back"],
      ["2", "Beta Bank", "Head of Operations", "Rahul Verma", "", "rahul@beta-demo.test", "", ""],
      ["3", "Gamma Fund", "Partner", "Madhavi", "", "madhavi@gamma-demo.test", "", ""],
    ]),
  );

  it("recognises the tracker's columns, including Designation and Number", () => {
    expect(imp.missingRequired).toEqual([]);
    expect(imp.headerMap).toMatchObject({ Company: "company", Designation: "job_title", Name: "first_name", Number: "phone", Email: "email" });
    expect(imp.unmapped).toEqual(["Sr no", "What did we pitch", "Updates"]);
  });

  it("greets by first name: the full name is split, not stored as the first name", () => {
    expect(imp.valid[0].fields).toMatchObject({ first_name: "Priya", last_name: "Sharma", phone: "9000000001", job_title: "Executive Vice President" });
    expect(imp.valid[1].fields).toMatchObject({ first_name: "Rahul", last_name: "Verma" });
    expect(imp.valid[2].fields.first_name).toBe("Madhavi");
    expect(imp.valid[2].fields.last_name).toBeUndefined();
  });

  it("keeps the sheet's own context columns as extra data for the drafter", () => {
    expect(imp.valid[0].extra).toEqual({ "Sr no": "1", "What did we pitch": "Fleet analytics", Updates: "Asked to call back" });
  });
});

describe("name handling does not interfere with sheets that are already split", () => {
  it("leaves First Name and Last Name columns alone", () => {
    const imp = buildLeadImport(sheet(["First Name", "Last Name", "Email"], [["Priya", "Sharma", "p@x.test"]]));
    expect(imp.valid[0].fields).toMatchObject({ first_name: "Priya", last_name: "Sharma" });
  });

  it("does not split a Name column when a separate Last Name column exists", () => {
    const imp = buildLeadImport(sheet(["Name", "Last Name", "Email"], [["Priya Kumari", "Sharma", "p@x.test"]]));
    expect(imp.valid[0].fields).toMatchObject({ first_name: "Priya Kumari", last_name: "Sharma" });
  });

  it("does not split a column that is explicitly the first name", () => {
    const imp = buildLeadImport(sheet(["First Name", "Email"], [["Mary Ann", "m@x.test"]]));
    expect(imp.valid[0].fields.first_name).toBe("Mary Ann");
  });
});
