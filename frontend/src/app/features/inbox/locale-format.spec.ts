import { signal } from '@angular/core';
import { I18nService } from '../../core/services/i18n.service';
import { LocaleFormat, intlLocale } from './locale-format';

/** A stand-in exposing only what LocaleFormat reads: the locale signal. */
function fakeI18n(code: string) {
  const locale = signal(code);
  return { service: { locale } as unknown as I18nService, locale };
}

describe('intlLocale', () => {
  it('maps hi and hi-* to hi-IN', () => {
    expect(intlLocale('hi')).toBe('hi-IN');
    expect(intlLocale('hi-IN')).toBe('hi-IN');
    expect(intlLocale('HI')).toBe('hi-IN');
  });

  it('maps everything else (en, unknown, empty) to en-IN', () => {
    expect(intlLocale('en')).toBe('en-IN');
    expect(intlLocale('en-US')).toBe('en-IN');
    expect(intlLocale('fr')).toBe('en-IN');
    expect(intlLocale('')).toBe('en-IN');
    expect(intlLocale(null)).toBe('en-IN');
  });
});

describe('LocaleFormat', () => {
  const day = new Date(2026, 11, 15, 14, 5);

  it('formats month names in the active language and follows a switch', () => {
    const { service, locale } = fakeI18n('en');
    const fmt = new LocaleFormat(service);
    expect(fmt.date(day, 'longMonthYear')).toBe(
      new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(day));

    locale.set('hi');
    expect(fmt.locale).toBe('hi-IN');
    expect(fmt.date(day, 'longMonthYear')).toBe(
      new Intl.DateTimeFormat('hi-IN', { month: 'long', year: 'numeric' }).format(day));
    expect(fmt.date(day, 'longMonthYear')).not.toContain('December');
  });

  it('returns an empty string for missing or invalid dates', () => {
    const fmt = new LocaleFormat(fakeI18n('en').service);
    expect(fmt.date(null)).toBe('');
    expect(fmt.date('')).toBe('');
    expect(fmt.date('not a date')).toBe('');
  });

  it('formats numbers and currency with Indian grouping', () => {
    const fmt = new LocaleFormat(fakeI18n('en').service);
    expect(fmt.number(1234567)).toBe('12,34,567');
    expect(fmt.currency(1500, 'INR')).toBe(
      new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(1500));
    expect(fmt.number(undefined)).toBe('');
  });

  it('falls back to <html lang> before the bundle has loaded', () => {
    const previous = document.documentElement.lang;
    document.documentElement.lang = 'hi';
    try {
      const fmt = new LocaleFormat(fakeI18n('').service);
      expect(fmt.locale).toBe('hi-IN');
    } finally {
      document.documentElement.lang = previous;
    }
  });
});
