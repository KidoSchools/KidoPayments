import { crc32 } from 'node:zlib';
import { deflateRawSync } from 'node:zlib';
import { excelDate, excelSerial, isXlsx, readXlsx, writeXlsx } from './xlsx';

/** Builds a minimal zip (some entries deflated, some stored) for tests. */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  Object.entries(files).forEach(([name, text], i) => {
    const raw = Buffer.from(text, 'utf8');
    const method = i % 2 === 0 ? 8 : 0;
    const body = method === 8 ? deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, body);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  });
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const workbook = (firstRid: string) =>
  `<workbook xmlns:r="r"><sheets><sheet name="Raw data" sheetId="1" r:id="${firstRid}"/><sheet name="Other" sheetId="2" r:id="rIdX"/></sheets></workbook>`;
const rels = '<Relationships><Relationship Id="rIdX" Target="worksheets/sheet1.xml"/><Relationship Id="rId7" Type="worksheet" Target="worksheets/sheet2.xml"/></Relationships>';

describe('readXlsx', () => {
  it('reads the first sheet with shared, inline and numeric cells, keeping gaps', () => {
    const file = zip({
      'xl/workbook.xml': workbook('rId7'),
      'xl/_rels/workbook.xml.rels': rels,
      'xl/sharedStrings.xml': '<sst><si><t>Vendor Name</t></si><si><r><t>Tom </t></r><r><t xml:space="preserve">&amp; Co</t></r></si><si><t>Account</t></si></sst>',
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>WRONG SHEET</t></is></c></row></sheetData></worksheet>',
      'xl/worksheets/sheet2.xml':
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"/><row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3"><v>46114</v></c><c r="C3" t="inlineStr"><is><t>Rent &lt;HO&gt;</t></is></c></row></sheetData></worksheet>',
    });
    expect(isXlsx(file)).toBe(true);
    expect(readXlsx(file)).toEqual([['Vendor Name', '', 'Account'], [], ['Tom & Co', '46114', 'Rent <HO>']]);
  });

  it('explains files it cannot read', () => {
    expect(isXlsx(Buffer.from('code,name'))).toBe(false);
    expect(() => readXlsx(Buffer.from('PK\u0003\u0004 not really a zip'))).toThrow(/readable Excel/);
    expect(() => readXlsx(zip({ 'word/document.xml': '<w/>' }))).toThrow(/Excel workbook/);
  });
});

describe('excelDate', () => {
  it('turns Excel day numbers into dates and ignores anything else', () => {
    expect(excelDate('46114')?.toISOString().slice(0, 10)).toBe('2026-04-02');
    expect(excelDate('46114.5')?.toISOString().slice(0, 10)).toBe('2026-04-02');
    expect(excelDate('15/04/2025')).toBeNull();
    expect(excelDate('12500')).toBeNull();
  });
});

describe('writeXlsx', () => {
  it('writes a workbook the reader reads back, keeping text exactly', () => {
    const day = new Date(Date.UTC(2026, 11, 7));
    const file = writeXlsx([
      ['N', 149319, day, 'R&D <Lab> "A"', '0712202601', null, '', 11],
      ['second'],
    ]);
    expect(isXlsx(file)).toBe(true);
    expect(readXlsx(file)).toEqual([
      ['N', '149319', '46363', 'R&D <Lab> "A"', '0712202601', '', '', '11'],
      ['second'],
    ]);
  });

  it('gives dates their Excel day number', () => {
    expect(excelSerial(new Date(Date.UTC(2026, 11, 7)))).toBe(46363);
    expect(excelDate('46363')?.toISOString().slice(0, 10)).toBe('2026-12-07');
  });
});
