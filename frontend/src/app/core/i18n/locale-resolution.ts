import type { LocaleStorage } from '@keshavsingh3197/web-config';

/**
 * The language contract shared by every keshavsingh.in app.
 *
 * <para>Two languages are supported — Hindi and English — and the one shown is resolved in this order:
 * the visitor's explicit choice (the shared `ks_lang` cookie, then this app's legacy localStorage key),
 * then the browser / OS language (`navigator.languages`), then the site's configured default, then
 * English. Anything that is not exactly `hi` or `en` is ignored rather than trusted.</para>
 *
 * <para>The cookie is what carries a choice made on one *.keshavsingh.in app to all the others; the
 * localStorage key is kept in step for apps that still read only that.</para>
 */
export const SUPPORTED_LOCALES = ['hi', 'en'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

/** The cookie every family app reads and writes for the visitor's explicit language choice. */
export const LANG_COOKIE = 'ks_lang';
/** The localStorage key the shared LocalizationClient uses unless the config overrides it. */
export const DEFAULT_PERSIST_KEY = 'ks_locale';
const ONE_YEAR_SECONDS = 31536000;
const FAMILY_DOMAIN = 'keshavsingh.in';

/** `hi` or `en` when the value is exactly one of them (case-insensitive, trimmed); otherwise null. */
export function asSupportedLocale(value: string | null | undefined): SupportedLocale | null {
  const v = (value ?? '').trim().toLowerCase();
  return (SUPPORTED_LOCALES as readonly string[]).includes(v) ? (v as SupportedLocale) : null;
}

/**
 * The first browser language whose base tag (before `-`) is supported: `hi-IN` → `hi`, `en-GB` → `en`.
 * `navigator.languages` reflects the OS language when the user has not set a browser preference.
 */
export function browserLocale(languages: readonly string[] | null | undefined): SupportedLocale | null {
  for (const tag of languages ?? []) {
    const base = asSupportedLocale((tag ?? '').split('-')[0]);
    if (base) return base;
  }
  return null;
}

/** The browser's preferred languages, in order; empty outside a browser. */
export function navigatorLanguages(nav: Pick<Navigator, 'languages' | 'language'> | null | undefined =
  typeof navigator === 'undefined' ? undefined : navigator): string[] {
  if (!nav) return [];
  if (nav.languages?.length) return [...nav.languages];
  return nav.language ? [nav.language] : [];
}

/** Reads `ks_lang` from a `document.cookie` string. Invalid values read as absent. */
export function readLangCookie(cookie: string | null | undefined): SupportedLocale | null {
  for (const part of (cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== LANG_COOKIE) continue;
    let raw = part.slice(eq + 1).trim();
    try { raw = decodeURIComponent(raw); } catch { /* malformed escape: treat as the raw text */ }
    return asSupportedLocale(raw);
  }
  return null;
}

/**
 * The `Set-Cookie`-style string for remembering a choice. Shared across the family (Domain=.keshavsingh.in)
 * only when this page is itself on keshavsingh.in; anywhere else (localhost, a preview host) it is
 * host-only, because a browser rejects a Domain attribute that does not match the page.
 */
export function langCookieString(locale: SupportedLocale, hostname: string, https: boolean): string {
  const host = (hostname ?? '').toLowerCase();
  const parts = [`${LANG_COOKIE}=${locale}`, 'path=/', `max-age=${ONE_YEAR_SECONDS}`, 'SameSite=Lax'];
  if (host === FAMILY_DOMAIN || host.endsWith('.' + FAMILY_DOMAIN)) parts.push(`Domain=.${FAMILY_DOMAIN}`);
  if (https) parts.push('Secure');
  return parts.join('; ');
}

/** Everything the resolution order looks at, gathered so it can be tested without a browser. */
export interface LocaleInputs {
  /** The `ks_lang` cookie value. */
  cookie?: string | null;
  /** This app's legacy localStorage value. */
  legacy?: string | null;
  /** `navigator.languages`, in order. */
  languages?: readonly string[] | null;
  /** The site's configured default (manifest / runtime config). */
  siteDefault?: string | null;
  /** An admin policy that pins the language for everyone. Admin has none today; kept for parity. */
  forced?: string | null;
}

/** The visitor's explicit choice only: cookie, then legacy key. Null when they never chose. */
export function explicitLocale(inputs: LocaleInputs): SupportedLocale | null {
  return asSupportedLocale(inputs.cookie) ?? asSupportedLocale(inputs.legacy);
}

/** Forced policy → explicit choice → browser/OS → site default → `en`. Always returns hi or en. */
export function resolveLocale(inputs: LocaleInputs): SupportedLocale {
  return asSupportedLocale(inputs.forced)
    ?? explicitLocale(inputs)
    ?? browserLocale(inputs.languages)
    ?? asSupportedLocale(inputs.siteDefault)
    ?? 'en';
}

/** Minimal browser surface, injectable so tests can run against fakes. */
export interface LocaleEnvironment {
  getCookie(): string;
  setCookie(value: string): void;
  local: Pick<Storage, 'getItem' | 'setItem'> | null;
  hostname: string;
  https: boolean;
  languages(): string[];
}

export function browserEnvironment(): LocaleEnvironment {
  const hasDoc = typeof document !== 'undefined';
  let local: Storage | null = null;
  try {
    local = typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    // Storage can throw on access in private mode / a sandboxed frame.
    local = null;
  }
  return {
    getCookie: () => (hasDoc ? document.cookie : ''),
    setCookie: (value) => { if (hasDoc) document.cookie = value; },
    local,
    hostname: typeof location === 'undefined' ? '' : location.hostname,
    https: typeof location !== 'undefined' && location.protocol === 'https:',
    languages: () => navigatorLanguages(),
  };
}

/**
 * The {@link LocaleStorage} handed to the shared LocalizationClient.
 *
 * <para>`getItem` answers with the language to START in — the explicit choice if there is one, else
 * the browser / OS language — so the client's own "stored → browser → default" walk lands on a
 * supported language even before the server manifest has loaded (the client cannot match the browser
 * against an empty language list). When neither gives hi/en it returns '' and the client falls through
 * to the site default. Nothing is persisted by reading.</para>
 *
 * <para>`setItem` — called only when the visitor picks a language — writes the shared cookie and this
 * app's localStorage key.</para>
 */
export class KsLangStorage implements LocaleStorage {
  constructor(private readonly env: LocaleEnvironment = browserEnvironment()) {}

  /** The explicit choice alone (cookie, then legacy key). A legacy-only choice is copied to the cookie. */
  explicit(persistKey: string = DEFAULT_PERSIST_KEY): SupportedLocale | null {
    const cookie = readLangCookie(safe(() => this.env.getCookie(), ''));
    if (cookie) return cookie;
    const legacy = asSupportedLocale(safe(() => this.env.local?.getItem(persistKey) ?? null, null));
    if (legacy) this.writeCookie(legacy);
    return legacy;
  }

  /** The full resolution, for showing the right language before the catalogue has loaded. */
  resolve(persistKey: string = DEFAULT_PERSIST_KEY, siteDefault?: string | null): SupportedLocale {
    return resolveLocale({
      cookie: this.explicit(persistKey),
      languages: safe(() => this.env.languages(), []),
      siteDefault,
    });
  }

  getItem(key: string): string | null {
    return this.explicit(key) ?? browserLocale(safe(() => this.env.languages(), [])) ?? '';
  }

  setItem(key: string, value: string): void {
    const locale = asSupportedLocale(value);
    if (!locale) return;
    this.writeCookie(locale);
    try {
      this.env.local?.setItem(key || DEFAULT_PERSIST_KEY, locale);
    } catch {
      // Storage unavailable: the cookie still carries the choice.
    }
  }

  private writeCookie(locale: SupportedLocale): void {
    try {
      this.env.setCookie(langCookieString(locale, this.env.hostname, this.env.https));
    } catch {
      // Cookies disabled: the choice lasts for this page only.
    }
  }
}

function safe<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

/** The Intl locale for formatting dates, numbers and currency in the active language. */
export function intlLocale(locale: string): 'hi-IN' | 'en-IN' {
  return asSupportedLocale(locale) === 'hi' ? 'hi-IN' : 'en-IN';
}
