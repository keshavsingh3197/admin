import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { localeInterceptor } from './locale.interceptor';
import { I18nService } from '../services/i18n.service';
import { environment } from '../../../environments/environment';

describe('localeInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => { /* never answers */ })));
    document.cookie = 'ks_lang=en; path=/';
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([localeInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    backend.verify();
    document.cookie = 'ks_lang=; path=/; max-age=0';
    localStorage.removeItem('ks_locale');
    vi.unstubAllGlobals();
  });

  it('sends the active language to this app\'s API, and follows a switch', () => {
    http.get(`${environment.apiUrl}/search`).subscribe();
    expect(backend.expectOne(`${environment.apiUrl}/search`).request.headers.get('Accept-Language')).toBe('en, hi;q=0.5');

    TestBed.inject(I18nService).use('hi');
    http.get(`${environment.apiUrl}/search`).subscribe();
    expect(backend.expectOne(`${environment.apiUrl}/search`).request.headers.get('Accept-Language')).toBe('hi, en;q=0.5');
  });

  it('leaves requests to other origins alone', () => {
    http.get('https://example.invalid/data').subscribe();
    expect(backend.expectOne('https://example.invalid/data').request.headers.has('Accept-Language')).toBe(false);
  });
});
