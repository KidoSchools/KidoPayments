import { cell, csvKey, issuesText, readCsv, yesNo } from './csv';

describe('csv helpers', () => {
  it('normalises headers', () => {
    expect(csvKey(' Zoho Books Account* ')).toBe('zoho_books_account');
    expect(csvKey('Bill-Date')).toBe('bill_date');
  });

  it('reads rows with spreadsheet row numbers, trimming cells and skipping blank lines', () => {
    const { columns, rows } = readCsv('﻿Code*, Name \n a , One \n\n,,\nB,Two\n', { required: ['code', 'name'], maxRows: 10 });
    expect(columns).toEqual(['code', 'name']);
    expect(rows).toEqual([
      { row: 2, values: { code: 'a', name: 'One' } },
      { row: 3, values: { code: 'B', name: 'Two' } },
    ]);
  });

  it('explains missing columns and too many rows', () => {
    expect(() => readCsv('code\nA', { required: ['code', 'name'], maxRows: 10 })).toThrow('The file needs “name” column.');
    expect(() => readCsv('a\n1\n2\n3', { required: ['a'], maxRows: 2 })).toThrow(/up to 2 rows/);
  });

  it('reads alternatives, yes/no and validation messages', () => {
    expect(cell({ a: '', b: 'x' }, 'a', 'b')).toBe('x');
    expect(cell({}, 'a')).toBe('');
    expect([yesNo('Yes'), yesNo('n'), yesNo(''), yesNo('maybe')]).toEqual([true, false, null, null]);
    expect(issuesText([{ path: ['bank', 'ifsc'], message: 'Bad.' }, { path: [], message: 'Whole.' }])).toBe('bank.ifsc: Bad.; Whole.');
  });
});
