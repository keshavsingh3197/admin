import {
  KsLangStorage,
  LocaleEnvironment,
  asSupportedLocale,
  browserLocale,
  explicitLocale,
  intlLocale,
  langCookieString,
  navigatorLanguages,
  readLangCookie,
  resolveLocale,
} from './locale-resolution';

/** An in-memory browser: a cookie jar that keeps the last write per name, and a Map for storage. */
function fakeEnv(opts: { cookie?: string; local?: Record<string, string>; languages?: string[]; hostname?: string; https?: boolean } = {}) {
  const writes: string[] = [];
  let cookie = opts.cookie ?? '';
  const store = new Map(Object.entries(opts.local ?? {}));
  const env: LocaleEnvironment = {
    getCookie: () => cookie,
    setCookie: (value: string) => {
      writes.push(value);
      const pair = value.split(';')[0];
      const name = pair.split('=')[0];
      cookie = [...cookie.split(';').map(p => p.trim()).filter(p => p && !p.startsWith(name + '=')), pair].join('; ');
    },
    local: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    hostname: opts.hostname ?? 'localhost',
    https: opts.https ?? false,
    languages: () => opts.languages ?? [],
  };
  return { env, writes, store, cookie: () => cookie };
}

describe('locale resolution order', () => {
  it('prefers the ks_lang cookie over everything else the visitor did not force', () => {
    expect(resolveLocale({ cookie: 'hi', legacy: 'en', languages: ['en-US'], siteDefault: 'en' })).toBe('hi');
    expect(resolveLocale({ cookie: 'en', legacy: 'hi', languages: ['hi-IN'], siteDefault: 'hi' })).toBe('en');
  });

  it('falls back to the legacy localStorage key when there is no cookie', () => {
    expect(resolveLocale({ legacy: 'hi', languages: ['en-US'], siteDefault: 'en' })).toBe('hi');
  });

  it('uses the browser / OS language when the visitor never chose — the site default does not override it', () => {
    expect(resolveLocale({ languages: ['hi-IN', 'en-US'], siteDefault: 'en' })).toBe('hi');
    expect(resolveLocale({ languages: ['en-GB'], siteDefault: 'hi' })).toBe('en');
  });

  it('walks navigator.languages to the first supported base language', () => {
    expect(resolveLocale({ languages: ['fr-FR', 'de', 'hi-IN', 'en'], siteDefault: 'en' })).toBe('hi');
  });

  it('uses the site default, then English, when the browser offers neither language', () => {
    expect(resolveLocale({ languages: ['fr-FR'], siteDefault: 'hi' })).toBe('hi');
    expect(resolveLocale({ languages: ['fr-FR'], siteDefault: 'ta' })).toBe('en');
    expect(resolveLocale({})).toBe('en');
  });

  it('ignores anything that is not exactly hi or en', () => {
    for (const bad of ['fr', 'hindi', 'hi-IN', 'EN-us', '<script>', ' ', 'en;']) {
      expect(resolveLocale({ cookie: bad, legacy: bad, languages: ['fr'], siteDefault: 'en' })).toBe('en');
    }
    expect(asSupportedLocale(' HI ')).toBe('hi');
    expect(explicitLocale({ cookie: 'xx', legacy: 'yy' })).toBeNull();
  });

  it('honours a forced policy locale first', () => {
    expect(resolveLocale({ forced: 'hi', cookie: 'en', languages: ['en-US'] })).toBe('hi');
    expect(resolveLocale({ forced: 'zz', cookie: 'en' })).toBe('en');
  });

  it('matches browser tags by base language only', () => {
    expect(browserLocale(['en-IN'])).toBe('en');
    expect(browserLocale(['hi'])).toBe('hi');
    expect(browserLocale(['english'])).toBeNull();
    expect(browserLocale([])).toBeNull();
  });

  it('reads navigator.languages, falling back to navigator.language', () => {
    expect(navigatorLanguages({ languages: ['hi-IN', 'en'], language: 'en' })).toEqual(['hi-IN', 'en']);
    expect(navigatorLanguages({ languages: [], language: 'hi-IN' })).toEqual(['hi-IN']);
    expect(navigatorLanguages(null)).toEqual([]);
  });

  it('maps the active language to an Intl locale', () => {
    expect(intlLocale('hi')).toBe('hi-IN');
    expect(intlLocale('en')).toBe('en-IN');
    expect(intlLocale('')).toBe('en-IN');
  });
});

describe('ks_lang cookie', () => {
  it('reads the value among other cookies and rejects invalid ones', () => {
    expect(readLangCookie('a=1; ks_lang=hi; b=2')).toBe('hi');
    expect(readLangCookie('ks_lang=en')).toBe('en');
    expect(readLangCookie('ks_lang=fr')).toBeNull();
    expect(readLangCookie('xks_lang=hi')).toBeNull();
    expect(readLangCookie('')).toBeNull();
  });

  it('is shared across keshavsingh.in only on a keshavsingh.in host', () => {
    expect(langCookieString('hi', 'admin.keshavsingh.in', true))
      .toBe('ks_lang=hi; path=/; max-age=31536000; SameSite=Lax; Domain=.keshavsingh.in; Secure');
    expect(langCookieString('en', 'keshavsingh.in', true)).toContain('Domain=.keshavsingh.in');
  });

  it('is host-only elsewhere, and Secure only over https', () => {
    expect(langCookieString('hi', 'localhost', false)).toBe('ks_lang=hi; path=/; max-age=31536000; SameSite=Lax');
    expect(langCookieString('hi', 'evilkeshavsingh.in', true)).not.toContain('Domain');
    expect(langCookieString('hi', 'keshavsingh.in.example.com', true)).not.toContain('Domain');
  });
});

describe('KsLangStorage', () => {
  it('answers the client with the explicit choice, then the browser language, then nothing', () => {
    expect(new KsLangStorage(fakeEnv({ cookie: 'ks_lang=hi', languages: ['en-US'] }).env).getItem('ks_locale')).toBe('hi');
    expect(new KsLangStorage(fakeEnv({ languages: ['hi-IN'] }).env).getItem('ks_locale')).toBe('hi');
    expect(new KsLangStorage(fakeEnv({ languages: ['fr'] }).env).getItem('ks_locale')).toBe('');
  });

  it('copies a legacy-only choice into the shared cookie', () => {
    const fake = fakeEnv({ local: { ks_locale: 'hi' }, languages: ['en-US'] });
    const storage = new KsLangStorage(fake.env);
    expect(storage.getItem('ks_locale')).toBe('hi');
    expect(readLangCookie(fake.cookie())).toBe('hi');
  });

  it('reads the legacy value from the configured persistence key', () => {
    const fake = fakeEnv({ local: { custom_key: 'hi' }, languages: ['en'] });
    expect(new KsLangStorage(fake.env).resolve('custom_key', 'en')).toBe('hi');
  });

  it('does not persist anything just by reading the browser language', () => {
    const fake = fakeEnv({ languages: ['hi-IN'] });
    new KsLangStorage(fake.env).getItem('ks_locale');
    expect(fake.writes).toEqual([]);
    expect(fake.store.size).toBe(0);
  });

  it('writes both the cookie and the localStorage key when the visitor chooses', () => {
    const fake = fakeEnv({ hostname: 'admin.keshavsingh.in', https: true });
    new KsLangStorage(fake.env).setItem('ks_locale', 'hi');
    expect(fake.writes).toEqual(['ks_lang=hi; path=/; max-age=31536000; SameSite=Lax; Domain=.keshavsingh.in; Secure']);
    expect(fake.store.get('ks_locale')).toBe('hi');
  });

  it('refuses to store an unsupported value', () => {
    const fake = fakeEnv();
    new KsLangStorage(fake.env).setItem('ks_locale', 'fr');
    expect(fake.writes).toEqual([]);
    expect(fake.store.size).toBe(0);
  });

  it('resolves with the site default only when there is no choice and no supported browser language', () => {
    expect(new KsLangStorage(fakeEnv({ languages: ['de'] }).env).resolve('ks_locale', 'hi')).toBe('hi');
    expect(new KsLangStorage(fakeEnv({ languages: ['en-US'] }).env).resolve('ks_locale', 'hi')).toBe('en');
  });

  it('survives a storage that throws', () => {
    const fake = fakeEnv({ languages: ['hi'] });
    fake.env.local = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
    };
    const storage = new KsLangStorage(fake.env);
    expect(storage.getItem('ks_locale')).toBe('hi');
    expect(() => storage.setItem('ks_locale', 'en')).not.toThrow();
    expect(readLangCookie(fake.cookie())).toBe('en');
  });
});
