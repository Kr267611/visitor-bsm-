import { normalizeIndianPhone, type PartyImportRow } from '@visitor/shared';
import { unzipSync } from 'fflate';
import { parseCsv } from './csv';

export interface PartyFileResult {
  rows: PartyImportRow[];
  /** Rows left out: no name, or not a party account (staff, salary, bank and so on). */
  skipped: number;
  error?: string;
}

const NO_NAME = 'No "Name" column found. The first row must have the headings.';
const UNREADABLE = 'This file could not be read. Upload the Excel (.xlsx) or CSV file from the ERP.';

const NAME_HEADINGS = ['name', 'party', 'party name'];
const MARKA_HEADINGS = ['group', 'marka'];
/** In order of preference: the ERP has Mobile 1 and Mobile 2. */
const MOBILE_HEADINGS = ['mobile 1', 'mobile', 'mobile no', 'mobile number', 'phone', 'mobile 2'];
const TYPE_HEADING = 'account type';

/**
 * Only customers, suppliers and brokers are parties. Salary, staff, bank, asset and P&L
 * accounts must never reach the public party search.
 */
export function isPartyAccount(type: string): boolean {
  const t = type.trim().toUpperCase();
  if (t === 'SUNDRY DEBTORS' || t === 'BROKER/AGENT') return true;
  if (t.startsWith('CREDITORS FOR SALARY') || t.startsWith('CREDITORS-DIRECTORS')) return false;
  return t.startsWith('CREDITORS');
}

/** Picks the name, marka (ERP "Group") and mobile columns by heading; every other column is ignored. */
export function partyRows(table: string[][]): PartyFileResult {
  const headings = (table[0] ?? []).map((h) => h.trim().toLowerCase());
  const nameAt = headings.findIndex((h) => NAME_HEADINGS.includes(h));
  if (nameAt < 0) return { rows: [], skipped: 0, error: NO_NAME };
  const markaAt = headings.findIndex((h) => MARKA_HEADINGS.includes(h));
  const typeAt = headings.indexOf(TYPE_HEADING);
  const mobileAt = MOBILE_HEADINGS.map((h) => headings.indexOf(h)).filter((i) => i >= 0);

  const rows: PartyImportRow[] = [];
  let skipped = 0;
  for (const cells of table.slice(1)) {
    const name = (cells[nameAt] ?? '').trim();
    if (!name || (typeAt >= 0 && !isPartyAccount(cells[typeAt] ?? ''))) {
      skipped++;
      continue;
    }
    const marka = markaAt >= 0 ? (cells[markaAt] ?? '').trim() : '';
    // The first column that holds a real number; the ERP often has "0" or nothing.
    const mobile = mobileAt.map((i) => normalizeIndianPhone(cells[i] ?? '')).find(Boolean);
    rows.push({ name, ...(marka && { marka }), ...(mobile && { mobile }) });
  }
  return { rows, skipped };
}

/** Reads the ERP export: Excel (xlsx, which the ERP names .xls) or CSV. */
export async function readPartyFile(file: File): Promise<PartyFileResult> {
  const bytes = new Uint8Array(await readBytes(file));
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK": xlsx is a zip file
  try {
    if (isZip) return partyRows(xlsxTable(bytes));
    if (/\.csv$/i.test(file.name) || file.type === 'text/csv') return partyRows(parseCsv(new TextDecoder().decode(bytes)));
  } catch {
    // Falls through to the message below.
  }
  return { rows: [], skipped: 0, error: UNREADABLE };
}

function readBytes(file: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, code: string) => {
    if (code[0] !== '#') return ENTITIES[code] ?? whole;
    const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
  });
}

/** All the text in one shared string or inline string, rich-text runs included. */
const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1])).join('');

/** "A" -> 0, "Z" -> 25, "AA" -> 26. */
function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** The first worksheet as rows of cell text. */
function xlsxTable(bytes: Uint8Array): string[][] {
  const files = unzipSync(bytes, { filter: (f) => f.name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(f.name) });
  const text = (name: string) => (files[name] ? new TextDecoder().decode(files[name]) : '');
  const sheetName = Object.keys(files)
    .filter((n) => n.startsWith('xl/worksheets/'))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))[0];
  if (!sheetName) throw new Error('No worksheet');
  const shared = [...text('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));

  const table: string[][] = [];
  for (const row of text(sheetName).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const cell of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1];
      const body = cell[2] ?? '';
      const ref = attrs.match(/\br="([A-Z]+)\d+"/);
      const type = attrs.match(/\bt="(\w+)"/)?.[1];
      const value = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const content =
        type === 's' ? (shared[Number(value)] ?? '') : type === 'inlineStr' ? textOf(body) : value !== undefined ? decode(value) : '';
      cells[ref ? columnIndex(ref[1]) : cells.length] = content;
    }
    const filled = Array.from(cells, (c) => c ?? '');
    if (filled.some((c) => c.trim() !== '')) table.push(filled);
  }
  return table;
}
