import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { LoginComponent } from './login.component';
import { AuthService } from '../../core/services/auth.service';
import { environment } from '../../../environments/environment';

/**
 * The ?return= allowlist is an open-redirect guard: these cases must never leave the SPA. Each
 * rejected value falls back to the launcher ('/') through the router, never window.location.
 */
describe('LoginComponent return allowlist', () => {
  function setup(returnUrl: string) {
    const navigated: string[] = [];
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { user: () => ({ roles: ['Admin'] }), forceClear: () => {} } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ return: returnUrl }) } } },
        { provide: Router, useValue: { navigateByUrl: (u: string) => { navigated.push(u); return Promise.resolve(true); } } },
      ],
    });
    const component = TestBed.runInInjectionContext(() => new LoginComponent());
    return { component, navigated };
  }

  it('rejects the API origin (its /s/{code} short links redirect anywhere)', () => {
    const { component, navigated } = setup(`${new URL(environment.apiUrl).origin}/s/x`);
    component.finish();
    expect(navigated).toEqual(['/']);
  });

  it('rejects plain http for a keshavsingh.in host', () => {
    const { component, navigated } = setup('http://blog.keshavsingh.in/');
    component.finish();
    expect(navigated).toEqual(['/']);
  });

  it('rejects a foreign origin and a protocol-relative path', () => {
    for (const value of ['https://evil.example/', '//evil.example/']) {
      TestBed.resetTestingModule();
      const { component, navigated } = setup(value);
      component.finish();
      expect(navigated).toEqual(['/']);
    }
  });

  it('keeps an internal path inside the SPA', () => {
    const { component, navigated } = setup('/notes');
    component.finish();
    expect(navigated).toEqual(['/notes']);
  });
});
