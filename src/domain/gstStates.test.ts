import { findState, stateName, stateOfGstin } from './gstStates';

describe('GST states', () => {
  it('reads the state from a GSTIN', () => {
    expect(stateOfGstin('33AAACK1234M1Z5')?.code).toBe('TN');
    expect(stateOfGstin('36aaacs1234m1z5'.toUpperCase())?.code).toBe('TS');
    expect(stateOfGstin('33AAACK')).toBeNull();
    expect(stateOfGstin('')).toBeNull();
  });

  it('finds a state however it is written on a bill', () => {
    for (const [text, code] of [
      ['Tamil Nadu', 'TN'],
      ['TAMILNADU', 'TN'],
      ['Tamil Nadu (33)', 'TN'],
      ['tn', 'TN'],
      ['29', 'KA'],
      ['Karnataka - KA', 'KA'],
      ['Telangana', 'TS'],
      ['Orissa', 'OR'],
      ['State: 27', 'MH'],
    ] as const)
      expect(findState(text)?.code, text).toBe(code);
    expect(findState('Atlantis')).toBeNull();
    expect(findState(null)).toBeNull();
  });

  it('names a state code', () => {
    expect(stateName('KA')).toBe('Karnataka');
    expect(stateName('')).toBe('');
  });
});
