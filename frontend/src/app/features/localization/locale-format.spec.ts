import { formatDateTime, formatFixed, formatNumber, intlLocale, languageName, uiLocale } from './locale-format';

describe('locale-format', () => {
  it('reduces any tag to hi or en', () => {
    expect(uiLocale('hi')).toBe('hi');
    expect(uiLocale('hi-IN')).toBe('hi');
    expect(uiLocale('HI')).toBe('hi');
    expect(uiLocale('en-GB')).toBe('en');
    expect(uiLocale('fr')).toBe('en');
    expect(uiLocale('')).toBe('en');
    expect(uiLocale(null)).toBe('en');
    expect(intlLocale('hi')).toBe('hi-IN');
    expect(intlLocale('en')).toBe('en-IN');
  });

  it('formats numbers with Indian grouping in both languages', () => {
    expect(formatNumber(1234567, 'en')).toBe('12,34,567');
    expect(formatNumber(1234567, 'hi')).toBe(new Intl.NumberFormat('hi-IN').format(1234567));
    expect(formatNumber(null, 'en')).toBe('');
    expect(formatNumber('x', 'en')).toBe('');
    expect(formatFixed(28.6, 'en', 4)).toBe('28.6000');
  });

  it('formats month names in the active language', () => {
    const iso = '2026-12-14T10:30:00Z';
    expect(formatDateTime(iso, 'en', 'mediumDate')).toContain('Dec');
    expect(formatDateTime(iso, 'hi', 'mediumDate')).toContain('दिस');
    expect(formatDateTime(iso, 'hi', 'mediumDate')).not.toContain('Dec');
    expect(formatDateTime('', 'en')).toBe('');
    expect(formatDateTime('not a date', 'en')).toBe('');
  });

  it('keeps a date-only value on its calendar day', () => {
    expect(formatDateTime('2026-12-01', 'en', 'dayMonth')).toBe('1 Dec');
  });

  it('names languages in the UI language', () => {
    expect(languageName('en', 'en')).toBe('English');
    expect(languageName('hi', 'hi')).toBe('हिन्दी');
    expect(languageName('en', 'hi')).not.toBe('English');
    expect(languageName('zz-invalid-tag-!!', 'en', 'Custom')).toBe('Custom');
  });
});
