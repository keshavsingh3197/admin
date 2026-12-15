import { toLocalInputValue } from './short-links.component';

/**
 * The edit dialog fills a `datetime-local` input from the stored UTC expiry, and save() reads that
 * input back as local time. Opening a link and saving it untouched must leave the expiry unchanged,
 * whatever zone the browser is in.
 */
describe('toLocalInputValue', () => {
  it('round-trips a UTC expiry through the local datetime input unchanged', () => {
    const stored = '2026-12-15T10:00:00.000Z';
    const inputValue = toLocalInputValue(stored);
    // What save() does with the untouched field.
    expect(new Date(inputValue).toISOString()).toBe(stored);
  });

  it('produces the yyyy-MM-ddTHH:mm shape the input expects', () => {
    expect(toLocalInputValue('2026-01-02T03:04:00Z')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });

  it('returns an empty value for an unparseable timestamp', () => {
    expect(toLocalInputValue('not a date')).toBe('');
  });
});
