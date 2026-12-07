import ExcelJS from "exceljs";
import { LEAD_COLUMNS, SERVICE_COLUMNS, mapHeaders, normalizeHeader, type LeadColumnKey, type ServiceColumnKey } from "@mailapp/shared";
import { AppError } from "../../lib/errors.js";

export interface ParsedSheet {
  headers: string[];
  rows: Array<Record<string, string>>; // header -> cell text, sheet order preserved
  sheetName: string;
  /** 1-based row of the worksheet that was used as the header (rows above it are titles or notes). */
  headerRow: number;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmail(v: string): boolean {
  return v.length <= 254 && EMAIL_RE.test(v);
}

export function normalizeEmail(v: string): string {
  return v.trim().toLowerCase();
}

function cellText(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("text" in v) return String(v.text);
    if ("result" in v) return v.result === undefined || v.result === null ? "" : String(v.result);
    if (v instanceof Date) return v.toISOString();
    if ("hyperlink" in v) return String((v as { text?: string }).text ?? v.hyperlink);
  }
  return String(v).trim();
}

type HeaderSpec = Record<string, { required: boolean; aliases: readonly string[] }>;

/** How many rows from the top, and how many worksheets, are searched for the real header. */
const HEADER_SEARCH_ROWS = 30;
const HEADER_SEARCH_SHEETS = 8;

function readHeaderCells(ws: ExcelJS.Worksheet, rowNo: number): { headers: string[]; colIndex: number[] } {
  const headers: string[] = [];
  const colIndex: number[] = [];
  ws.getRow(rowNo).eachCell({ includeEmpty: false }, (cell, col) => {
    const h = cellText(cell).trim();
    if (h) {
      headers.push(h);
      colIndex.push(col);
    }
  });
  return { headers, colIndex };
}

/**
 * Parse a worksheet of an xlsx/csv buffer into header-keyed rows. With `preferSheet`, a
 * worksheet of that name is used when present; otherwise the first non-empty one.
 *
 * Real sheets often start with a title, a legend or summary lines before the column headers. When the caller
 * passes its column definitions (`columns`), the header is the row, in the first few rows of any worksheet, that
 * contains the most recognised columns, so a banner on row 1 no longer hides the real header. Without `columns`
 * (or when nothing is recognised) the header is the first non-empty row, as before.
 */
export async function parseSheet(buffer: Buffer, filename: string, preferSheet?: string, columns?: HeaderSpec): Promise<ParsedSheet> {
  const wb = new ExcelJS.Workbook();
  const lower = filename.toLowerCase();
  let ws: ExcelJS.Worksheet | undefined;
  let candidates: ExcelJS.Worksheet[] = [];
  try {
    if (lower.endsWith(".csv")) {
      const { Readable } = await import("node:stream");
      ws = await wb.csv.read(Readable.from(buffer));
      candidates = ws ? [ws] : [];
    } else {
      await wb.xlsx.load(buffer as unknown as ArrayBuffer);
      const preferred = preferSheet ? wb.worksheets.find((w) => w.name.toLowerCase() === preferSheet.toLowerCase() && w.rowCount > 0) : undefined;
      ws = preferred ?? wb.worksheets.find((w) => w.rowCount > 0) ?? wb.worksheets[0];
      candidates = [ws, ...wb.worksheets.filter((w) => w !== ws && w.rowCount > 0)].filter(Boolean).slice(0, HEADER_SEARCH_SHEETS);
    }
  } catch (err) {
    throw AppError.badRequest(`Could not read spreadsheet: ${(err as Error).message}`);
  }
  if (!ws) throw AppError.badRequest("Spreadsheet contains no worksheets");

  // Header row = the row with the most recognised columns (when we know what to look for)...
  let headerRowNo = 0;
  if (columns) {
    let best = 0;
    for (const cand of candidates) {
      for (let r = 1; r <= Math.min(cand.rowCount, HEADER_SEARCH_ROWS); r++) {
        const { headers } = readHeaderCells(cand, r);
        if (!headers.length) continue;
        const m = mapHeaders(headers, columns);
        const score = Object.keys(m.mapped).length * 10 - m.missingRequired.length;
        if (Object.keys(m.mapped).length > 0 && score > best) {
          best = score;
          ws = cand;
          headerRowNo = r;
        }
      }
    }
  }
  // ...otherwise the first row with any content.
  if (!headerRowNo) {
    for (let r = 1; r <= Math.min(ws.rowCount, 20); r++) {
      const row = ws.getRow(r);
      const hasValue = row.values && (row.values as unknown[]).some((v) => v !== null && v !== undefined && String(v).trim() !== "");
      if (hasValue) {
        headerRowNo = r;
        break;
      }
    }
  }
  if (!headerRowNo) throw AppError.badRequest("Spreadsheet is empty");

  const { headers, colIndex } = readHeaderCells(ws, headerRowNo);
  if (headers.length === 0) throw AppError.badRequest("No header row found");

  const rows: Array<Record<string, string>> = [];
  for (let r = headerRowNo + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const rec: Record<string, string> = {};
    let any = false;
    headers.forEach((h, i) => {
      const t = cellText(row.getCell(colIndex[i])).trim();
      rec[h] = t;
      if (t) any = true;
    });
    if (any) rows.push(rec);
  }
  return { headers, rows, sheetName: ws.name, headerRow: headerRowNo };
}

export interface LeadImportRow {
  rowNumber: number;
  email: string;
  fields: Partial<Record<LeadColumnKey, string>>;
  extra: Record<string, string>;
}

export interface LeadImportResult {
  headerMap: Record<string, LeadColumnKey>;
  unmapped: string[];
  missingRequired: LeadColumnKey[];
  valid: LeadImportRow[];
  invalid: Array<{ row: number; reason: string }>;
  duplicates: number;
  totalRows: number;
}

/** Headers that hold a whole name ("Priya Sharma") rather than just the first name. */
const FULL_NAME_HEADERS = new Set(["name", "full name", "contact name", "contact person", "person"]);
const HONORIFIC = /^(?:mr|mrs|ms|miss|mx|dr|prof|shri|smt|sri)\.?$/i;

/**
 * Split "Dr. Priya Sharma" into { first: "Priya", last: "Sharma" }. A leading honorific is dropped when a name follows it; a
 * single word is a first name only. Used when a sheet has one "Name" column, so the greeting reads "Hi Priya," and not
 * "Hi Dr. Priya Sharma,".
 */
export function splitFullName(raw: string): { first: string; last: string } {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  if (parts.length > 1 && HONORIFIC.test(parts[0])) parts.shift();
  if (parts.length === 0) return { first: "", last: "" };
  return { first: parts[0], last: parts.slice(1).join(" ") };
}

/** Map + validate parsed rows into lead records. Duplicates (by email) keep the first occurrence. */
export function buildLeadImport(sheet: ParsedSheet): LeadImportResult {
  const { mapped, unmapped, missingRequired } = mapHeaders(sheet.headers, LEAD_COLUMNS);
  const valid: LeadImportRow[] = [];
  const invalid: Array<{ row: number; reason: string }> = [];
  const seen = new Set<string>();
  let duplicates = 0;
  const emailHeader = Object.entries(mapped).find(([, k]) => k === "email")?.[0];
  // One "Name" column holds a full name: split it unless the sheet also has its own last-name column.
  const hasLastName = Object.values(mapped).includes("last_name");
  const fullNameHeader = hasLastName ? undefined : Object.entries(mapped).find(([h, k]) => k === "first_name" && FULL_NAME_HEADERS.has(normalizeHeader(h)))?.[0];

  sheet.rows.forEach((rec, i) => {
    const rowNumber = i + 2; // 1-based, header is row 1 (approximation for reporting)
    const fields: Partial<Record<LeadColumnKey, string>> = {};
    const extra: Record<string, string> = {};
    for (const [h, v] of Object.entries(rec)) {
      const key = mapped[h];
      if (key) fields[key] = v;
      else extra[h] = v;
    }
    const rawEmail = emailHeader ? rec[emailHeader] ?? "" : "";
    const email = normalizeEmail(rawEmail);
    if (!email) {
      invalid.push({ row: rowNumber, reason: "missing email" });
      return;
    }
    if (!isValidEmail(email)) {
      invalid.push({ row: rowNumber, reason: `invalid email "${rawEmail}"` });
      return;
    }
    if (seen.has(email)) {
      duplicates++;
      return;
    }
    seen.add(email);
    if (fields.website) fields.website = fields.website.trim();
    if (fullNameHeader && fields.first_name) {
      const { first, last } = splitFullName(fields.first_name);
      fields.first_name = first;
      if (last) fields.last_name = last;
    }
    valid.push({ rowNumber, email, fields, extra });
  });

  return { headerMap: mapped, unmapped, missingRequired, valid, invalid, duplicates, totalRows: sheet.rows.length };
}

export interface ServiceImportRow {
  rowNumber: number;
  fields: Partial<Record<ServiceColumnKey, string>>;
}

export function buildServiceImport(sheet: ParsedSheet): {
  rows: ServiceImportRow[];
  errors: Array<{ row: number; reason: string }>;
  missingRequired: ServiceColumnKey[];
} {
  const { mapped, missingRequired } = mapHeaders(sheet.headers, SERVICE_COLUMNS);
  const rows: ServiceImportRow[] = [];
  const errors: Array<{ row: number; reason: string }> = [];
  sheet.rows.forEach((rec, i) => {
    const fields: Partial<Record<ServiceColumnKey, string>> = {};
    for (const [h, v] of Object.entries(rec)) {
      const key = mapped[h];
      if (key) fields[key] = v;
    }
    if (!fields.name?.trim()) errors.push({ row: i + 2, reason: "missing name" });
    else if (!fields.description?.trim()) errors.push({ row: i + 2, reason: "missing description" });
    else rows.push({ rowNumber: i + 2, fields });
  });
  return { rows, errors, missingRequired };
}

/**
 * Split "a; b | c" style cells into a list. Commas are not separators here: value propositions and proof points are
 * sentences that legitimately contain them.
 */
export function splitList(v: string | undefined): string[] {
  if (!v) return [];
  return v
    .split(/[;\n|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Tags are short words, so a comma separates them too ("ai, agents" is two tags, not one). */
export function splitTags(v: string | undefined): string[] {
  if (!v) return [];
  return v
    .split(/[;,\n|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
