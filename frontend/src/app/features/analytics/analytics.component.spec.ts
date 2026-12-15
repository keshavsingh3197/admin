import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { AnalyticsComponent } from './analytics.component';
import { AnalyticsService } from '../../core/services/analytics.service';
import { AuthService } from '../../core/services/auth.service';
import { I18nService } from '../../core/services/i18n.service';
import { EcosystemOverview } from '../../core/models/analytics.models';

/** A stand-in catalogue: just enough Hindi and English to tell which language a render used. */
const CATALOGUE: Record<string, Record<string, string>> = {
  hi: {
    'admin.nav.analytics': 'विश्लेषण',
    'admin.analytics.trendTitle': '7 दिनों का ट्रैफ़िक रुझान',
    'admin.analytics.noSites': 'अभी तक कोई वेबसाइट कॉन्फ़िगर नहीं की गई है',
  },
  en: {
    'admin.nav.analytics': 'Analytics',
    'admin.analytics.trendTitle': '7-day traffic trend',
    'admin.analytics.noSites': 'No websites configured yet',
  },
};

class FakeI18n {
  readonly locale = signal('hi');
  t(key: string, params?: Record<string, string | number>): string {
    let text = CATALOGUE[this.locale()][key] ?? key;
    for (const [name, value] of Object.entries(params ?? {})) text = text.replace(`{${name}}`, String(value));
    return text;
  }
}

const OVERVIEW: EcosystemOverview = {
  totalVisits24h: 1234567,
  uniqueVisitors24h: 10,
  totalVisits7d: 20,
  topWebsiteName: 'Portfolio',
  dailyTrend: [{ date: '2026-12-01', visits: 5, uniqueVisitors: 3 }],
  websites: [],
  topPages: [],
  topCountries: [],
} as unknown as EcosystemOverview;

describe('AnalyticsComponent language', () => {
  let i18n: FakeI18n;

  beforeEach(async () => {
    i18n = new FakeI18n();
    await TestBed.configureTestingModule({
      imports: [AnalyticsComponent],
      providers: [
        provideRouter([]),
        { provide: I18nService, useValue: i18n },
        { provide: AuthService, useValue: { hasRole: () => false } },
        {
          provide: AnalyticsService,
          useValue: {
            getWebsites: () => of([]),
            getOverview: () => of(OVERVIEW),
            getDashboard: () => of(null),
            trackVisit: () => of(undefined),
          },
        },
      ],
    }).compileComponents();
  });

  it('renders every heading in the selected language and switches without a reload', () => {
    const fixture = TestBed.createComponent(AnalyticsComponent);
    fixture.detectChanges();
    const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(text()).toContain('विश्लेषण');
    expect(text()).toContain('अभी तक कोई वेबसाइट कॉन्फ़िगर नहीं की गई है');
    expect(text()).not.toContain('Analytics');

    i18n.locale.set('en');
    fixture.detectChanges();
    expect(text()).toContain('Analytics');
    expect(text()).toContain('No websites configured yet');
    expect(text()).not.toContain('विश्लेषण');
  });

  it('formats numbers and month names with the active locale', () => {
    const fixture = TestBed.createComponent(AnalyticsComponent);
    fixture.detectChanges();
    const cmp = fixture.componentInstance;

    expect(cmp.dt('2026-12-01', 'dayMonth')).toBe(new Intl.DateTimeFormat('hi-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date('2026-12-01T00:00:00Z')));
    i18n.locale.set('en');
    expect(cmp.dt('2026-12-01', 'dayMonth')).toBe('1 Dec');
    expect(cmp.num(1234567)).toBe('12,34,567');
  });
});
