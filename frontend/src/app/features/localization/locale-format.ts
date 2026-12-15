/**
 * Locale-aware formatting for the admin console's own screens.
 *
 * Angular's `number` / `date` pipes format with the build-time LOCALE_ID (en-US) whatever language
 * the visitor picked, so a Hindi screen still showed English month names and US grouping. These
 * helpers use `Intl` with the active UI language instead — 'hi' → hi-IN, anything else → en-IN — so
 * dates, numbers and language names follow the language switch with no extra locale data bundled.
 */

/** The two languages the console is translated into. */
export type UiLocale = 'hi' | 'en';

/** Reduces any language tag ('hi', 'hi-IN', 'en-GB', '') to a supported UI language. */
export function uiLocale(code: string | null | undefined): UiLocale {
  return String(code ?? '').trim().toLowerCase().split('-')[0] === 'hi' ? 'hi' : 'en';
}

/** The `Intl` locale for a UI language: Indian conventions in both. */
export function intlLocale(code: string | null | undefined): string {
  return uiLocale(code) === 'hi' ? 'hi-IN' : 'en-IN';
}

/** Formats a number with the active language's grouping; blank for a missing / non-numeric value. */
export function formatNumber(
  value: number | string | null | undefined,
  code: string | null | undefined,
  options?: Intl.NumberFormatOptions,
): string {
  if (value === null || value === undefined || value === '') return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return new Intl.NumberFormat(intlLocale(code), options).format(n);
}

/** A fixed number of fraction digits, e.g. coordinates: `formatFixed(28.6, 'hi', 4)` → "28.6000". */
export function formatFixed(
  value: number | null | undefined,
  code: string | null | undefined,
  minFraction: number,
  maxFraction = minFraction,
): string {
  return formatNumber(value, code, { minimumFractionDigits: minFraction, maximumFractionDigits: maxFraction });
}

/** The date/time shapes the console uses — named after the Angular date-pipe formats they replace. */
export type DateStyle = 'short' | 'medium' | 'mediumDate' | 'shortTime' | 'dayMonth';

const DATE_STYLES: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  short: { day: 'numeric', month: 'numeric', year: '2-digit', hour: 'numeric', minute: '2-digit' },
  medium: { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' },
  mediumDate: { day: 'numeric', month: 'short', year: 'numeric' },
  shortTime: { hour: 'numeric', minute: '2-digit' },
  dayMonth: { day: 'numeric', month: 'short' },
};

/** A calendar date with no time ("2026-12-14"); parsed and shown in UTC so it never shifts a day. */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Formats a date/time in the active language; blank for a missing or unparseable value. */
export function formatDateTime(
  value: string | number | Date | null | undefined,
  code: string | null | undefined,
  style: DateStyle = 'medium',
): string {
  if (value === null || value === undefined || value === '') return '';
  const dateOnly = typeof value === 'string' && DATE_ONLY.test(value);
  const date = value instanceof Date ? value : new Date(dateOnly ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return '';
  const options = dateOnly ? { ...DATE_STYLES[style], timeZone: 'UTC' } : DATE_STYLES[style];
  return new Intl.DateTimeFormat(intlLocale(code), options).format(date);
}

/**
 * A language's name in the active UI language — 'en' reads "English" on an English screen and
 * "अंग्रेज़ी" on a Hindi one. Falls back to the given name (or the code) where `Intl` cannot help.
 */
export function languageName(code: string, uiCode: string | null | undefined, fallback?: string): string {
  try {
    const name = new Intl.DisplayNames([intlLocale(uiCode)], { type: 'language' }).of(code);
    if (name && name.toLowerCase() !== code.toLowerCase()) return name;
  } catch {
    // An invalid tag (an admin can register any code) — the registry's own name is the best we have.
  }
  return fallback || code;
}

/**
 * A status / error message held as a translation key (plus params) rather than as text, so a banner
 * that is already on screen re-renders in the new language after a switch. `text` carries a message
 * that is already human-readable — the API's own validation error — and is shown as-is.
 */
export interface UiMessage {
  key?: string;
  params?: Record<string, string | number>;
  text?: string;
}

export const msgKey = (key: string, params?: Record<string, string | number>): UiMessage => ({ key, params });

/** The server's error text when it sent one, otherwise the given fallback key. */
export function msgFromError(serverText: unknown, fallbackKey: string, params?: Record<string, string | number>): UiMessage {
  return typeof serverText === 'string' && serverText.trim() ? { text: serverText } : { key: fallbackKey, params };
}
