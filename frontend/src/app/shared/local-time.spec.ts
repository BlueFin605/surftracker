import { addDays, fromLocalInput, toLocalDate, toLocalInput } from './local-time';

describe('local time helpers', () => {
  it('round-trips a date-time box value to the minute', () => {
    const value = '2026-12-25T09:07';
    const iso = fromLocalInput(value);
    expect(iso).toMatch(/Z$/);
    expect(toLocalInput(iso!)).toBe(value);
    expect(toLocalDate(iso!)).toBe('2026-12-25');
  });

  it.each(['', 'rubbish', '2026-12-25'])('gives undefined for %j', (value) => {
    expect(fromLocalInput(value)).toBeUndefined();
  });

  it('adds days across a month and year end', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
  });
});
