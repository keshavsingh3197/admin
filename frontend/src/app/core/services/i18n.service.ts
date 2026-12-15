import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Observable, from } from 'rxjs';
import {
  CONFIG_KEYS,
  LocalizationClient,
  PublicLocale,
  TranslationBundle,
} from '@keshavsingh3197/web-config';
import { environment } from '../../../environments/environment';
import { ConfigService } from './config.service';
import {
  DEFAULT_PERSIST_KEY,
  KsLangStorage,
  SUPPORTED_LOCALES,
  SupportedLocale,
  asSupportedLocale,
  intlLocale,
} from '../i18n/locale-resolution';
import { BUILTIN_STRINGS } from '../i18n/builtin-strings';

/** What the picker offers when the server has not (yet) said which languages are enabled. */
const BUILTIN_LOCALES: PublicLocale[] = [
  {
    code: 'en', englishName: 'English', nativeName: 'English', direction: 'ltr', icon: '', isDefault: true,
    dateFormat: '', numberFormat: '', currencyCode: 'INR',
  },
  {
    code: 'hi', englishName: 'Hindi', nativeName: 'हिन्दी', direction: 'ltr', icon: '', isDefault: false,
    dateFormat: '', numberFormat: '', currencyCode: 'INR',
  },
];

/**
 * The Angular adapter over {@link LocalizationClient}. Every user-facing string comes from the API
 * (`GET /api/i18n/bundle/{locale}`) rather than the build, so adding a language or fixing a wording is
 * a database edit.
 *
 * In a template: `{{ i18n.t('common.actions.save') }}` or the `t` pipe. `t()` reads a signal, so
 * switching language re-renders every string in place — no reload, no page state lost.
 *
 * Language resolution follows the family contract (see `core/i18n/locale-resolution.ts`): the shared
 * `ks_lang` cookie, then the legacy localStorage key, then the browser / OS language, then the site
 * default. Hindi and English are the only languages served. A key the catalogue does not have yet
 * falls back to the shell's built-in Hindi/English text ({@link BUILTIN_STRINGS}) in the ACTIVE
 * language, so a cold backend or a not-yet-seeded key never drops a Hindi page into English.
 */
@Injectable({ providedIn: 'root' })
export class I18nService {
  private config = inject(ConfigService);

  /** Reads/writes the `ks_lang` cookie + localStorage; handed to the client as its storage. */
  readonly storage = new KsLangStorage();

  /** `admin` is this app's own strings; `common` and `brand` are shared with every other app. */
  private client = this.createClient(['common', 'admin', 'brand']);

  private readonly bundle = signal<TranslationBundle | null>(null);

  /**
   * The active language. Resolved locally at construction — so the first paint (the cold-start banner,
   * the login form) is already in the visitor's language — then set on a switch and confirmed by
   * whatever the server actually serves.
   */
  private readonly active = signal<SupportedLocale>(this.storage.resolve(DEFAULT_PERSIST_KEY));

  readonly locale = this.active.asReadonly();
  /** `hi-IN` / `en-IN`, for Intl date, number and currency formatting. */
  readonly intlLocale = computed(() => intlLocale(this.active()));
  readonly direction = computed<'ltr' | 'rtl'>(() => this.bundle()?.direction ?? 'ltr');
  readonly ready = computed(() => this.bundle() !== null);

  /**
   * The languages to offer: the server's enabled list restricted to Hindi/English, or both built in
   * when the server has not answered (a picker must work before — or without — the API).
   */
  readonly locales = computed<PublicLocale[]>(() => {
    this.config.config();
    this.bundle();
    const served = this.client.locales.filter((l) => asSupportedLocale(l.code));
    return served.length ? served : BUILTIN_LOCALES;
  });

  /** Rendered unless an admin has turned the picker off, and only when there is a choice to make. */
  readonly showPicker = computed(() => {
    this.config.config();
    return this.config.bool(CONFIG_KEYS.i18nShowLanguagePicker, true) && this.locales().length > 1;
  });

  constructor() {
    this.applyDocumentLanguage(this.active());
    const off = this.listen();
    inject(DestroyRef).onDestroy(() => {
      off();
      this.client.dispose();
    });
  }

  /**
   * Loads the manifest and the resolved language's bundle, then starts polling for editor changes.
   * Call once at startup, after the central config has loaded.
   *
   * @param namespaces Overrides the bundles this app asks for. Rarely needed.
   */
  init(namespaces?: string[]): Observable<TranslationBundle | null> {
    if (namespaces?.length) {
      this.client.dispose();
      this.client = this.createClient(namespaces);
      this.listen();
    }
    // The config may name a different persistence key, and a site default; re-resolve with both.
    if (!this.bundle()) {
      const siteDefault = this.config.config()?.defaultLocale ?? null;
      this.setActive(this.storage.resolve(this.persistKey(), siteDefault));
    }
    return from(this.client.init());
  }

  /**
   * Switches language: remembers the choice (the shared `ks_lang` cookie + localStorage, so it carries
   * to every keshavsingh.in app), re-fetches, updates `lang`/`dir`. No reload.
   */
  use(code: string): void {
    const locale = asSupportedLocale(code);
    if (!locale) return;
    this.storage.setItem(this.persistKey(), locale);
    this.setActive(locale);
    void this.client.use(locale);
  }

  /** Re-fetches the current language, so an editor's save shows without waiting for the next poll. */
  reload(): void {
    void this.client.reload();
  }

  /**
   * Translates a key, interpolating `{name}` placeholders. A key the catalogue lacks — or any key while
   * a switch is still fetching the new language — falls back to the built-in text in the active
   * language; only a key known to neither renders as the key itself, visible on the page, which is what
   * gets a gap noticed instead of shipping a blank label.
   */
  t(key: string, params?: Record<string, string | number>): string {
    const locale = this.active();
    const bundle = this.bundle();
    const served = asSupportedLocale(bundle?.locale) === locale ? bundle?.entries?.[key] : undefined;
    const template = served ?? BUILTIN_STRINGS[key]?.[locale] ?? (bundle ? this.client.t(key) : key);
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      params[name] === undefined ? match : String(params[name]));
  }

  /**
   * Resolves a config entry that holds a translation key to text in the current language; a plain entry
   * is returned as-is. This is how a configured label — a brand name, a tagline — is both editable and
   * translatable.
   */
  configText(key: string, fallback = ''): string {
    this.config.config();
    const raw = this.config.text(key, '');
    if (!raw) return fallback;
    if (!this.config.isLocalized(key)) return raw;
    const text = this.t(raw);
    return text === raw ? fallback || raw : text;
  }

  /** Formats a date in the current language (`hi-IN` / `en-IN`). */
  formatDate(value: string | Date | null | undefined, options?: Intl.DateTimeFormatOptions): string {
    if (!value) return '';
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat(this.intlLocale(), options ?? { year: 'numeric', month: 'short', day: '2-digit' })
      .format(date);
  }

  /** Date and time — the replacement for Angular's `date: 'medium'`, which only ever formats en-US. */
  formatDateTime(value: string | Date | null | undefined): string {
    return this.formatDate(value, { dateStyle: 'medium', timeStyle: 'short' });
  }

  /** Formats a number in the current language. */
  formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
    return new Intl.NumberFormat(this.intlLocale(), options).format(value);
  }

  readonly keys = CONFIG_KEYS;
  readonly supported = SUPPORTED_LOCALES;

  private createClient(namespaces: string[]): LocalizationClient {
    return new LocalizationClient({
      apiBase: environment.apiUrl,
      namespaces,
      config: this.config.runtime,
      storage: this.storage,
    });
  }

  /** Mirrors the client into signals; the served language confirms (or corrects) the active one. */
  private listen(): () => void {
    return this.client.onChange((value) => {
      this.bundle.set(value);
      const served = asSupportedLocale(value?.locale);
      if (served) this.active.set(served);
    });
  }

  private persistKey(): string {
    return this.config.text(CONFIG_KEYS.i18nPersistKey, DEFAULT_PERSIST_KEY) || DEFAULT_PERSIST_KEY;
  }

  private setActive(locale: SupportedLocale): void {
    this.active.set(locale);
    this.applyDocumentLanguage(locale);
  }

  private applyDocumentLanguage(locale: SupportedLocale): void {
    if (typeof document !== 'undefined') document.documentElement.lang = locale;
  }
}
