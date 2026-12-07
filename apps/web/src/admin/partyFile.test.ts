import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { partyRows, readPartyFile } from './partyFile';

describe('party list from the ERP', () => {
  it('takes Name and Group (the marka) and keeps only party accounts', () => {
    const result = partyRows([
      ['Code', 'Name', 'Group', 'Short Name', 'Account Type', 'Mobile 1'],
      ['101', 'RAM TEXTILES', 'RAM TEX', 'RT', 'SUNDRY DEBTORS', '9876543210'],
      ['102', 'Shree Colours', '', '', 'CREDITORS FOR COLOR/CHEM', ''],
      ['103', 'Some Employee', 'STAFF', '', 'CREDITORS FOR SALARY', '9999999999'],
      ['104', 'HDFC Bank', '', '', 'BANK', ''],
      ['105', 'A Director', '', '', 'CREDITORS-DIRECTORS REMUNARATI', ''],
      ['106', 'Patel Agency', 'PATEL', '', 'BROKER/AGENT', ''],
      ['107', '', 'NO NAME', '', 'SUNDRY DEBTORS', ''],
    ]);
    expect(result.error).toBeUndefined();
    expect(result.rows).toEqual([
      { name: 'RAM TEXTILES', marka: 'RAM TEX', mobile: '+919876543210' },
      { name: 'Shree Colours' },
      { name: 'Patel Agency', marka: 'PATEL' },
    ]);
    expect(result.skipped).toBe(4);
  });

  it('without an Account Type column every named row is kept; "Marka" and "Party Name" headings work too', () => {
    const result = partyRows([
      ['Party Name', 'Marka'],
      ['Ganesh Silk', 'GANESH'],
      ['  Kumar Traders  ', ''],
    ]);
    expect(result.rows).toEqual([{ name: 'Ganesh Silk', marka: 'GANESH' }, { name: 'Kumar Traders' }]);
    expect(result.skipped).toBe(0);
  });

  it('takes the mobile number from Mobile 1, or Mobile 2 when Mobile 1 is empty or not a number', () => {
    const result = partyRows([
      ['Name', 'Group', 'Mobile 1', 'Mobile 2'],
      ['RAM TEXTILES', 'RAM TEX', '98765 43210', '9811100001'],
      ['Shree Fabrics', '', '0', '9811100002'],
      ['Ganesh Silk', '', '', ''],
      ['Kumar Traders', '', '12345', ''],
    ]);
    expect(result.rows).toEqual([
      { name: 'RAM TEXTILES', marka: 'RAM TEX', mobile: '+919876543210' },
      { name: 'Shree Fabrics', mobile: '+919811100002' },
      { name: 'Ganesh Silk' },
      { name: 'Kumar Traders' },
    ]);
  });

  it('a single "Mobile No" or "Phone" column works too', () => {
    expect(partyRows([['Party Name', 'Mobile No'], ['Ganesh Silk', '+91 98111 00003']]).rows).toEqual([
      { name: 'Ganesh Silk', mobile: '+919811100003' },
    ]);
    expect(partyRows([['Name', 'Phone'], ['Ganesh Silk', '9811100004']]).rows).toEqual([{ name: 'Ganesh Silk', mobile: '+919811100004' }]);
  });

  it('a file without a Name column is explained', () => {
    expect(partyRows([['Code', 'City'], ['1', 'Surat']]).error).toBe('No "Name" column found. The first row must have the headings.');
    expect(partyRows([]).error).toBe('No "Name" column found. The first row must have the headings.');
  });

  it('reads the ERP Excel file (xlsx, even when named .xls), with shared text and escaped characters', async () => {
    const strings = ['Code', 'Name', 'Group', 'Account Type', 'P &amp; L TEXTILES', 'P&amp;L', 'SUNDRY DEBTORS', 'Staff One', 'STAFF ADVANCE'];
    const sharedStrings = `<?xml version="1.0"?><sst>${strings.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`;
    const sheet = `<?xml version="1.0"?><worksheet><sheetData>
      <row r="1"><c t="s" r="A1"><v>0</v></c><c t="s" r="B1"><v>1</v></c><c t="s" r="C1"><v>2</v></c><c t="s" r="D1"><v>3</v></c></row>
      <row r="2"><c r="A2"><v>5</v></c><c t="s" r="B2"><v>4</v></c><c t="s" r="C2"><v>5</v></c><c t="s" r="D2"><v>6</v></c></row>
      <row r="3"><c r="A3"><v>6</v></c><c t="s" r="B3"><v>7</v></c><c r="C3" t="inlineStr"><is><t>X</t></is></c><c t="s" r="D3"><v>8</v></c></row>
    </sheetData></worksheet>`;
    const zip = zipSync({ 'xl/sharedStrings.xml': strToU8(sharedStrings), 'xl/worksheets/sheet1.xml': strToU8(sheet) });
    const file = new File([zip], 'LedgerList.xls');
    const result = await readPartyFile(file);
    expect(result.rows).toEqual([{ name: 'P & L TEXTILES', marka: 'P&L' }]);
    expect(result.skipped).toBe(1);
  });

  it('reads a CSV file', async () => {
    const file = new File(['Name,Group\r\nRAM TEXTILES,RAM TEX\r\n'], 'parties.csv', { type: 'text/csv' });
    expect((await readPartyFile(file)).rows).toEqual([{ name: 'RAM TEXTILES', marka: 'RAM TEX' }]);
  });

  it('a file that is neither Excel nor CSV is explained', async () => {
    const file = new File(['not a spreadsheet'], 'photo.xlsx');
    expect((await readPartyFile(file)).error).toBe('This file could not be read. Upload the Excel (.xlsx) or CSV file from the ERP.');
  });
});
