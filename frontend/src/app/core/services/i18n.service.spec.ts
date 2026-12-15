import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { I18nService } from './i18n.service';
import { readLangCookie } from '../i18n/locale-resolution';
import { BUILTIN_STRINGS } from '../i18n/builtin-strings';

/** Pretends the browser / OS language is the given list, for the length of one test. */
function setBrowserLanguages(languages: string[]): void {
  Object.defineProperty(navigator, 'languages', { configurable: true, get: () => languages });
}

function clearChoice(): void {
  document.cookie = 'ks_lang=; path=/; max-age=0';
  localStorage.removeItem('ks_locale');
}

/** A catalogue that answers every bundle request with one marker string per locale. */
function stubCatalogue(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (url: string) => {
    const match = /\/i18n\/bundle\/(\w+)/.exec(String(url));
    if (!match) return new Response('null', { status: 404 });
    const locale = match[1];
    return new Response(JSON.stringify({
      locale, direction: 'ltr', version: '1', namespaces: ['admin'],
      entries: { 'admin.nav.users': locale === 'hi' ? 'सदस्य (catalogue)' : 'Members (catalogue)' },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('I18nService language contract', () => {
  const originalLanguages = Object.getOwnPropertyDescriptor(navigator, 'languages');

  beforeEach(() => {
    clearChoice();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  });

  afterEach(() => {
    clearChoice();
    vi.unstubAllGlobals();
    if (originalLanguages) Object.defineProperty(navigator, 'languages', originalLanguages);
    else delete (navigator as unknown as Record<string, unknown>)['languages'];
  });

  it('starts in the browser language before anything has loaded', () => {
    setBrowserLanguages(['hi-IN', 'en-US']);
    const i18n = TestBed.inject(I18nService);
    expect(i18n.locale()).toBe('hi');
    expect(i18n.intlLocale()).toBe('hi-IN');
    expect(document.documentElement.lang).toBe('hi');
  });

  it('lets an explicit ks_lang choice beat the browser language', () => {
    setBrowserLanguages(['hi-IN']);
    document.cookie = 'ks_lang=en; path=/';
    expect(TestBed.inject(I18nService).locale()).toBe('en');
  });

  it('falls back to English when the browser offers neither language', () => {
    setBrowserLanguages(['fr-FR']);
    expect(TestBed.inject(I18nService).locale()).toBe('en');
  });

  it('renders built-in text in the active language when the catalogue has not loaded', () => {
    setBrowserLanguages(['hi-IN']);
    const i18n = TestBed.inject(I18nService);
    expect(i18n.t('admin.login.title')).toBe(BUILTIN_STRINGS['admin.login.title'].hi);
    expect(i18n.t('admin.dashboard.welcomeNamed', { name: 'Asha' })).toBe('स्वागत है, Asha');
    expect(i18n.t('admin.not.a.key')).toBe('admin.not.a.key');
  });

  it('switching writes the shared cookie + localStorage and changes language without a reload', async () => {
    setBrowserLanguages(['en-US']);
    stubCatalogue();
    const i18n = TestBed.inject(I18nService);
    expect(i18n.t('admin.login.title')).toBe('Sign in');

    i18n.use('hi');
    // Immediately, from the built-in text, while the Hindi bundle is still on its way.
    expect(i18n.locale()).toBe('hi');
    expect(i18n.t('admin.login.title')).toBe(BUILTIN_STRINGS['admin.login.title'].hi);
    expect(readLangCookie(document.cookie)).toBe('hi');
    expect(localStorage.getItem('ks_locale')).toBe('hi');
    expect(document.documentElement.lang).toBe('hi');

    // Then from the catalogue once it arrives — the catalogue wins over the built-in text.
    await vi.waitFor(() => expect(i18n.t('admin.nav.users')).toBe('सदस्य (catalogue)'));
  });

  it('ignores a switch to an unsupported language', () => {
    setBrowserLanguages(['en-US']);
    const i18n = TestBed.inject(I18nService);
    i18n.use('fr');
    expect(i18n.locale()).toBe('en');
    expect(readLangCookie(document.cookie)).toBeNull();
  });

  it('never shows the previous language\'s catalogue text after a switch', async () => {
    setBrowserLanguages(['en-US']);
    stubCatalogue();
    const i18n = TestBed.inject(I18nService);
    await firstValueFrom(i18n.init());
    expect(i18n.t('admin.nav.users')).toBe('Members (catalogue)');

    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => { /* never answers */ })));
    i18n.use('hi');
    expect(i18n.t('admin.nav.users')).toBe(BUILTIN_STRINGS['admin.nav.users'].hi);
  });

  it('offers both languages in the picker before the server has answered', () => {
    setBrowserLanguages(['en-US']);
    const i18n = TestBed.inject(I18nService);
    expect(i18n.locales().map(l => l.code).sort()).toEqual(['en', 'hi']);
    expect(i18n.showPicker()).toBe(true);
  });

  it('formats dates and numbers for the active language', () => {
    setBrowserLanguages(['en-US']);
    const i18n = TestBed.inject(I18nService);
    const en = i18n.formatNumber(1234567);
    i18n.use('hi');
    expect(i18n.formatNumber(1234567)).toBe(new Intl.NumberFormat('hi-IN').format(1234567));
    expect(en).toBe(new Intl.NumberFormat('en-IN').format(1234567));
    expect(i18n.formatDate('2026-01-15T00:00:00Z', { month: 'long', timeZone: 'UTC' }))
      .toBe(new Intl.DateTimeFormat('hi-IN', { month: 'long', timeZone: 'UTC' }).format(new Date('2026-01-15T00:00:00Z')));
  });
});

describe('built-in strings', () => {
  it('has both a Hindi and an English value for every key', () => {
    for (const [key, value] of Object.entries(BUILTIN_STRINGS)) {
      expect(value.en.trim(), key).not.toBe('');
      expect(value.hi.trim(), key).not.toBe('');
    }
  });

  it('writes Hindi in Devanagari', () => {
    const devanagari = /[ऀ-ॿ]/;
    for (const [key, value] of Object.entries(BUILTIN_STRINGS)) {
      // A value that is only a placeholder or a brand/technical token may legitimately have none.
      const words = value.hi.replace(/\{\w+\}|PNG|JPEG|WEBP|GIF|MB|SMS|TURN|2FA|Caps Lock|Esc|keshavsingh\.in|[^A-Za-zऀ-ॿ]/g, '');
      if (words) expect(devanagari.test(value.hi), key).toBe(true);
    }
  });

  it('uses the same placeholders in both languages', () => {
    const names = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    for (const [key, value] of Object.entries(BUILTIN_STRINGS)) {
      expect(names(value.hi), key).toBe(names(value.en));
    }
  });
});
