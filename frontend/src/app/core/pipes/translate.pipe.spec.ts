import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TranslatePipe } from './translate.pipe';
import { I18nService } from '../services/i18n.service';
import { BUILTIN_STRINGS } from '../i18n/builtin-strings';

@Component({
  imports: [TranslatePipe],
  template: `<h1>{{ 'admin.login.title' | t }}</h1>`,
})
class HostComponent {}

describe('t pipe', () => {
  afterEach(() => {
    document.cookie = 'ks_lang=; path=/; max-age=0';
    localStorage.removeItem('ks_locale');
    vi.unstubAllGlobals();
  });

  it('re-renders in the new language after a switch (the old pure pipe kept the first language)', () => {
    // No network in a unit test: the switch is shown from the built-in strings.
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => { /* never answers */ })));
    document.cookie = 'ks_lang=en; path=/';
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const heading = () => (fixture.nativeElement as HTMLElement).querySelector('h1')!.textContent;
    expect(heading()).toBe(BUILTIN_STRINGS['admin.login.title'].en);

    TestBed.inject(I18nService).use('hi');
    fixture.detectChanges();
    expect(heading()).toBe(BUILTIN_STRINGS['admin.login.title'].hi);
  });
});
