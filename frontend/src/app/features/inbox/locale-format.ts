import { I18nService } from '../../core/services/i18n.service';

/**
 * Locale-aware date / number / currency formatting for the workspace screens.
 *
 * Angular's DatePipe / DecimalPipe / CurrencyPipe format with the build's LOCALE_ID (en-US) and the
 * Hindi locale data is not registered, so with Hindi selected they would still print "Dec" and "PM".
 * These helpers use Intl with the active language instead ('hi-IN' / 'en-IN').
 *
 * Every method reads the I18nService locale signal, so a template that calls them re-renders when the
 * language changes. Lives here (shared by the inbox tabs and the other workspace pages) until a core
 * pipe exists.
 */
export type DatePreset =
  /** 15 Dec 2026, 14:05 */
  | 'dateTime'
  /** 15 Dec 2026, 2:05:09 pm */
  | 'medium'
  /** 15 Dec 2026 */
  | 'date'
  /** Tue, 15 Dec 2026 */
  | 'weekdayDate'
  /** Tuesday, 15 December 2026 */
  | 'fullDate'
  /** 15 Dec */
  | 'dayMonth'
  /** Dec 2026 */
  | 'monthYear'
  /** December 2026 */
  | 'longMonthYear'
  /** Dec */
  | 'month'
  /** 14:05 */
  | 'time'
  /** 15 Dec, 14:05 */
  | 'dayMonthTime';

const PRESETS: Record<DatePreset, Intl.DateTimeFormatOptions> = {
  dateTime: { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false },
  medium: { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' },
  date: { day: 'numeric', month: 'short', year: 'numeric' },
  weekdayDate: { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' },
  fullDate: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  dayMonth: { day: 'numeric', month: 'short' },
  monthYear: { month: 'short', year: 'numeric' },
  longMonthYear: { month: 'long', year: 'numeric' },
  month: { month: 'short' },
  time: { hour: '2-digit', minute: '2-digit', hour12: false },
  dayMonthTime: { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false },
};

/** Maps a supported language code to the Intl locale used for formatting. */
export function intlLocale(code: string | null | undefined): 'hi-IN' | 'en-IN' {
  return (code ?? '').toLowerCase().split('-')[0] === 'hi' ? 'hi-IN' : 'en-IN';
}

export class LocaleFormat {
  constructor(private readonly i18n: I18nService) {}

  /** 'hi-IN' or 'en-IN'. Before the bundle loads it follows <html lang>, which the client sets first. */
  get locale(): 'hi-IN' | 'en-IN' {
    const code = this.i18n.locale()
      || (typeof document !== 'undefined' ? document.documentElement.lang : '')
      || 'en';
    return intlLocale(code);
  }

  date(value: string | number | Date | null | undefined, preset: DatePreset = 'date'): string {
    if (value === null || value === undefined || value === '') return '';
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat(this.locale, PRESETS[preset]).format(d);
  }

  number(value: number | null | undefined, maxFractionDigits = 0, minFractionDigits = 0): string {
    if (value === null || value === undefined || Number.isNaN(value)) return '';
    return new Intl.NumberFormat(this.locale, {
      minimumFractionDigits: minFractionDigits,
      maximumFractionDigits: Math.max(minFractionDigits, maxFractionDigits),
    }).format(value);
  }

  currency(value: number | null | undefined, currency = 'INR', maxFractionDigits = 0): string {
    if (value === null || value === undefined || Number.isNaN(value)) return '';
    return new Intl.NumberFormat(this.locale, {
      style: 'currency', currency, maximumFractionDigits: maxFractionDigits, minimumFractionDigits: 0,
    }).format(value);
  }

  percent(value: number | null | undefined, maxFractionDigits = 0): string {
    if (value === null || value === undefined || Number.isNaN(value)) return '';
    return new Intl.NumberFormat(this.locale, { style: 'percent', maximumFractionDigits: maxFractionDigits }).format(value);
  }

  /** Relative time ("5 minutes ago" / "5 मिनट पहले"). */
  relative(value: string | number | Date | null | undefined, now = Date.now()): string {
    if (value === null || value === undefined || value === '') return '';
    const t = (value instanceof Date ? value : new Date(value)).getTime();
    if (Number.isNaN(t)) return '';
    const seconds = Math.round((t - now) / 1000);
    const rtf = new Intl.RelativeTimeFormat(this.locale, { numeric: 'auto' });
    const abs = Math.abs(seconds);
    if (abs < 60) return rtf.format(seconds, 'second');
    if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute');
    if (abs < 86400) return rtf.format(Math.round(seconds / 3600), 'hour');
    if (abs < 86400 * 30) return rtf.format(Math.round(seconds / 86400), 'day');
    if (abs < 86400 * 365) return rtf.format(Math.round(seconds / (86400 * 30)), 'month');
    return rtf.format(Math.round(seconds / (86400 * 365)), 'year');
  }

  /** File size: "1.2 MB" with locale digits/separators. */
  bytes(n: number | null | undefined): string {
    if (n === null || n === undefined || Number.isNaN(n)) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let v = n;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${this.number(v, i === 0 ? 0 : 1)} ${units[i]}`;
  }
}
