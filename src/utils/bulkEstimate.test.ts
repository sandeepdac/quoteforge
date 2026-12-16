import { describe, it, expect } from 'vitest';
import { bulkToCsv, estimateRow } from './bulkEstimate';
import { DEFAULT_SHOP_SETTINGS } from '../constants';

describe('bulk estimate', () => {
  it('does not claim parts that are not machined work', () => {
    const sheet = { isTurned: false } as never;
    expect(estimateRow(sheet, { name: 'Mild Steel EN8', pricePerKg: 2.5 }, 1, DEFAULT_SHOP_SETTINGS as never, 0.25)).toBeNull();
  });

  it('CSV quotes cells, defuses formulas and leaves blanks for unclaimed parts', () => {
    const csv = bulkToCsv([
      { fileName: '=cmd|x.step', material: 'Brass, CZ121', quantity: 3, result: { machine: 'Mori', cuttingSec: 10, idleSec: 5, cycleSec: 16, unitPrice: 12.5, totalPrice: 37.5, verdict: 'warn', flags: ['a', 'b'] } },
      { fileName: 'sheet.step', material: 'Mild Steel EN8', quantity: 1, result: null, note: 'Not machined work' },
    ], '£');
    const [head, a, b] = csv.split('\r\n');
    expect(head).toContain('Unit price £');
    expect(a.startsWith("'=cmd|x.step")).toBe(true);
    expect(a).toContain('"Brass, CZ121"');
    expect(a).toContain('12.50');
    expect(a).toContain('a | b');
    expect(b).toContain('Not machined work');
  });
});
