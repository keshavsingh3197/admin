import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { I18nService } from '../services/i18n.service';
import { environment } from '../../../environments/environment';

/**
 * Tells this app's own API which language the visitor is using, so any endpoint that returns
 * user-visible text can answer in it. The browser's automatic Accept-Language reflects the OS/browser
 * preference, not the language chosen in the picker — this replaces it with the active one (`hi` /
 * `en`) on API calls only; requests to any other origin are left untouched.
 *
 * Accept-Language is a CORS-safelisted header, so this adds no preflight.
 */
export const localeInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith(environment.apiUrl) || req.headers.has('Accept-Language')) return next(req);
  const locale = inject(I18nService).locale();
  const fallback = locale === 'hi' ? 'en' : 'hi';
  return next(req.clone({ setHeaders: { 'Accept-Language': `${locale}, ${fallback};q=0.5` } }));
};
