import { Component, ElementRef, OnInit, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { SessionConflictInfo, SocialProvider, TwoFactorMethod } from '../../core/models/auth.models';
import { I18nService } from '../../core/services/i18n.service';
import { LanguagePickerComponent } from '../../shared/language-picker.component';
import { getPasskeyAssertion, passkeyErrorKey, isPasskeySupported, ServerCredentialOptions } from '../../core/services/webauthn';
import { environment } from '../../../environments/environment';

/**
 * Fixed translation keys for the `?socialError=<code>` values the OAuth callback redirects with.
 * The query string is attacker-controllable, so it is only ever used as a lookup key — never shown
 * verbatim (content-spoofing guard). Unknown values get the generic fallback key.
 */
const SOCIAL_ERROR_KEYS: ReadonlyMap<string, string> = new Map([
  ['cancelled', 'admin.login.error.socialCancelled'],
  ['unavailable', 'admin.login.error.socialUnavailable'],
  ['no_verified_email', 'admin.login.error.socialNoVerifiedEmail'],
  ['failed', 'admin.login.error.socialFailed'],
]);
const SOCIAL_ERROR_FALLBACK_KEY = 'admin.login.error.socialFailed';

/**
 * Central sign-in for the identity provider. Step 1 is email + password; if the account has
 * two-factor enabled, step 2 collects a TOTP / backup code (with email or SMS fallback when the
 * server offers it). On success the SSO cookie is set and the user is returned to ?return= or the
 * launcher.
 */
@Component({
  selector: 'app-login',
  imports: [FormsModule, RouterLink, LanguagePickerComponent],
  template: `
    <div class="login-wrap">
      <div class="login-card">
        <div class="login-top">
          <div class="login-brand" aria-hidden="true">
            <img class="login-logo" src="favicon.svg" alt="" aria-hidden="true" width="32" height="32">
          </div>
          <app-language-picker [compact]="true" />
        </div>
        <h1 class="login-title">{{ i18n.t('admin.login.title') }}</h1>
        <p class="login-sub">{{ i18n.t('admin.login.subtitle') }}</p>

        @if (checking()) {
          <p class="checking" role="status"><span class="spinner" aria-hidden="true"></span> {{ i18n.t('admin.login.checking') }}</p>
        } @else {

        <!-- Always rendered, so the first error is announced: a live region inserted together with
             its text is often missed by screen readers. -->
        <div class="error-slot" role="alert">
          @if (errorMessage()) {
            <div class="error-banner"><span aria-hidden="true">⚠</span> {{ errorText() }}</div>
          }
        </div>

        @if (removedSessionCount() !== null) {
          <div class="info-banner" role="status">
            {{ i18n.t(removedSessionCount() === 1 ? 'admin.login.sessionsRemoved.one' : 'admin.login.sessionsRemoved.other',
                      { count: i18n.formatNumber(removedSessionCount()!) }) }}
            <button type="button" class="btn-primary continue" (click)="finish()">{{ i18n.t('admin.login.continue') }}</button>
          </div>
        } @else if (sessionConflict()) {
          <div class="conflict-panel">
            <p class="login-sub">{{ i18n.t(sessionConflict()!.sessions.length === 1 ? 'admin.login.conflict.one' : 'admin.login.conflict.other') }}</p>
            <ul class="session-list">
              @for (s of sessionConflict()!.sessions; track s.id) {
                <li class="session-row">
                  <span class="session-info">
                    <strong>{{ s.deviceLabel || i18n.t('admin.login.unknownDevice') }}</strong>
                    <small>{{ i18n.t('admin.login.signedInAt', { when: i18n.formatDateTime(s.createdAt) }) }}</small>
                  </span>
                </li>
              }
            </ul>
            <button class="btn-primary" type="button" [class.btn-spin]="loading()" [disabled]="loading()"
                    [attr.aria-busy]="loading()" (click)="confirmSessionRemoval()">
              {{ i18n.t(loading() ? 'admin.login.replacingSession' : 'admin.login.replaceSession') }}
            </button>
            <button type="button" class="linkish back" (click)="cancelSessionConflict()">← {{ i18n.t('common.actions.cancel') }}</button>
          </div>
        } @else if (step() === 'credentials') {
          <form (ngSubmit)="submitCredentials()" [attr.aria-busy]="loading()">
            <div class="field">
              <label for="login-email">{{ i18n.t('admin.login.emailOrUsername') }}</label>
              <input id="login-email" class="input" type="text" name="email" autocomplete="username"
                     autocapitalize="off" spellcheck="false"
                     [(ngModel)]="email" [disabled]="loading()" required autofocus />
            </div>
            <div class="field">
              <label for="login-password">{{ i18n.t('admin.login.password') }}</label>
              <span class="input-affix">
                <input id="login-password" class="input" [type]="showPassword() ? 'text' : 'password'" name="password"
                       autocomplete="current-password" aria-describedby="login-caps"
                       [(ngModel)]="password" [disabled]="loading()" required
                       (keyup)="checkCaps($event)" (keydown)="checkCaps($event)" (blur)="capsLock.set(false)" />
                <button type="button" class="affix-btn" (click)="showPassword.set(!showPassword())"
                        [attr.aria-pressed]="showPassword()" aria-controls="login-password"
                        [attr.aria-label]="i18n.t(showPassword() ? 'admin.login.hidePassword' : 'admin.login.showPassword')">
                  {{ i18n.t(showPassword() ? 'admin.login.hide' : 'admin.login.show') }}
                </button>
              </span>
              <span id="login-caps" class="caps" aria-live="polite">
                @if (capsLock()) { <span aria-hidden="true">⇪</span> {{ i18n.t('admin.login.capsLock') }} }
              </span>
            </div>
            <button class="btn-primary" type="submit" [class.btn-spin]="loading()"
                    [disabled]="loading() || !email || !password" [attr.aria-busy]="loading()">
              {{ i18n.t(loading() ? 'admin.login.signingIn' : 'admin.login.submit') }}
            </button>
          </form>

          @if (passkeySupported) {
            <div class="or-divider"><span>{{ i18n.t('admin.login.or') }}</span></div>
            <button class="btn-passkey" type="button" [class.btn-spin]="passkeyLoading()"
                    [disabled]="loading() || passkeyLoading()" [attr.aria-busy]="passkeyLoading()"
                    (click)="signInWithPasskey()">
              @if (!passkeyLoading()) { <span aria-hidden="true">🔑</span> }
              {{ i18n.t(passkeyLoading() ? 'admin.login.passkeyWaiting' : 'admin.login.passkey') }}
            </button>
          }

          @if (socialProviders().length) {
            <div class="or-divider"><span>{{ i18n.t('admin.login.or') }}</span></div>
            @for (provider of socialProviders(); track provider.key) {
              <button class="btn-passkey social" type="button" [class.btn-spin]="socialLoading() === provider.key"
                      [disabled]="!!socialLoading()" [attr.aria-busy]="socialLoading() === provider.key"
                      (click)="signInWithProvider(provider.key)">
                @if (socialLoading() !== provider.key) { <span aria-hidden="true">{{ providerIcon(provider.key) }}</span> }
                {{ i18n.t(socialLoading() === provider.key ? 'admin.login.socialConnecting' : 'admin.login.socialSignIn',
                          { provider: provider.displayName }) }}
              </button>
            }
            <p class="social-note">{{ i18n.t('admin.login.socialNote') }}</p>
          }

          <p class="request-link">{{ i18n.t('admin.login.noAccount') }} <a routerLink="/request-account">{{ i18n.t('admin.login.requestAccess') }}</a></p>
        } @else {
          <form (ngSubmit)="submitTwoFactor()" [attr.aria-busy]="loading()">
            <p class="login-sub step-note">{{ i18n.t('admin.login.twoFactorOn') }}</p>
            <div class="field">
              <label for="login-code">{{ methodLabel() }}</label>
              <input id="login-code" #codeInput class="input code" type="text" name="code"
                     [attr.inputmode]="method() === 'BackupCode' ? 'text' : 'numeric'" autocomplete="one-time-code"
                     autocapitalize="off" spellcheck="false"
                     [(ngModel)]="code" [disabled]="loading()" required autofocus />
            </div>

            <button class="btn-primary" type="submit" [class.btn-spin]="loading()"
                    [disabled]="loading() || !code" [attr.aria-busy]="loading()">
              {{ i18n.t(loading() ? 'admin.login.verifying' : 'admin.login.verify') }}
            </button>

            <div class="alt-methods" role="group" [attr.aria-label]="i18n.t('admin.login.otherMethods')">
              @if (method() !== 'BackupCode') {
                <button type="button" class="linkish" (click)="useMethod('BackupCode')">{{ i18n.t('admin.login.useBackupCode') }}</button>
              }
              @if (method() !== 'Totp') {
                <button type="button" class="linkish" (click)="useMethod('Totp')">{{ i18n.t('admin.login.useAuthenticator') }}</button>
              }
              @if (emailFallback()) {
                <button type="button" class="linkish" (click)="sendEmail()">{{ i18n.t('admin.login.emailCode') }}</button>
              }
              @if (smsFallback()) {
                <button type="button" class="linkish" (click)="sendSms()">{{ i18n.t('admin.login.smsCode') }}</button>
              }
            </div>
            <button type="button" class="linkish back" (click)="reset()">← {{ i18n.t('admin.login.startOver') }}</button>
          </form>
        }

        }
      </div>
    </div>
  `,
  styles: [`
    .login-wrap { display: flex; justify-content: center; align-items: flex-start; min-height: 100vh; padding: var(--space-7) var(--space-4); }
    .login-card {
      width: 100%; max-width: 400px; background: var(--surface); color: var(--text);
      border: 1px solid var(--border); border-radius: var(--radius-lg); padding: var(--space-6); box-shadow: var(--shadow-md);
    }
    .login-top { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
    .login-brand {
      display: grid; place-items: center; width: 2.75rem; height: 2.75rem; margin-bottom: var(--space-3);
      border-radius: var(--radius-md); background: var(--brand-soft); font-size: 1.4rem;
    }
    .login-logo { width: 32px; height: 32px; border-radius: 8px; display: block; }
    .login-title { margin: 0 0 0.25rem; font-size: var(--text-xl); }
    .login-sub { margin: 0 0 1.5rem; color: var(--muted); font-size: 0.9rem; }
    .step-note { margin-bottom: var(--space-4); }
    .checking { display: flex; align-items: center; gap: var(--space-2); margin: 0; color: var(--muted); }
    .field { display: block; margin-bottom: 1rem; }
    .field > label { display: block; margin-bottom: 0.35rem; font-size: 0.85rem; font-weight: 600; color: var(--muted); }
    .input-affix > .input { padding-right: 4.75rem; }
    .input.code { font-family: var(--font-mono); font-size: 1.15rem; letter-spacing: 0.2em; }
    .caps { display: flex; gap: var(--space-1); min-height: 0; margin-top: var(--space-1); color: var(--warning); font-size: var(--text-xs); font-weight: 600; }
    .caps:empty { display: none; }
    .error-slot:empty { display: none; }
    .continue { margin-top: 0.75rem; }
    .social-note { margin: 0.5rem 0 0; color: var(--muted); font-size: var(--text-xs); }
    .request-link { margin: var(--space-5) 0 0; padding-top: var(--space-4); border-top: 1px solid var(--border); color: var(--muted); font-size: var(--text-sm); text-align: center; }
    .input {
      width: 100%; padding: 0.6rem 0.75rem; border: 1px solid var(--border); border-radius: 6px;
      font-size: 1rem; background: var(--surface); color: var(--text);
    }
    .input:focus {
      outline: none; border-color: var(--brand);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--brand) 20%, transparent);
    }
    .btn-primary {
      width: 100%; padding: 0.65rem 1rem; background: var(--brand); color: var(--brand-text); border: none;
      border-radius: 6px; font-size: 1rem; cursor: pointer; transition: filter 0.2s;
    }
    .btn-primary:hover:not(:disabled) { filter: brightness(0.92); }
    .btn-primary:disabled { opacity: 0.6; cursor: default; }
    .btn-primary, .btn-passkey { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-2); }
    .error-banner {
      background: var(--danger-soft); color: var(--danger); border: 1px solid var(--danger-border);
      border-radius: 6px; padding: 0.6rem 0.75rem; margin-bottom: 1rem; font-size: 0.9rem;
    }
    .alt-methods { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-top: 1rem; }
    .linkish {
      background: none; border: none; color: var(--brand); cursor: pointer; padding: 0;
      font-size: 0.85rem;
    }
    .linkish:hover { text-decoration: underline; }
    .back { margin-top: 1rem; color: var(--muted); }
    .or-divider { display: flex; align-items: center; text-align: center; color: var(--muted); font-size: 0.8rem; margin: 1.1rem 0; }
    .or-divider::before, .or-divider::after { content: ''; flex: 1; border-bottom: 1px solid var(--border); }
    .or-divider span { padding: 0 0.75rem; }
    .btn-passkey {
      width: 100%; padding: 0.65rem 1rem; background: var(--surface); color: var(--brand); border: 1px solid var(--brand);
      border-radius: 6px; font-size: 1rem; cursor: pointer; transition: background 0.2s;
    }
    .btn-passkey:hover:not(:disabled) { background: color-mix(in srgb, var(--brand) 12%, var(--surface)); }
    .btn-passkey:disabled { opacity: 0.6; cursor: default; }
    .btn-passkey.social + .btn-passkey.social { margin-top: 0.5rem; }
    .info-banner {
      background: var(--success-soft); color: var(--success); border: 1px solid var(--success-border);
      border-radius: 6px; padding: 0.75rem; margin-bottom: 1rem; font-size: 0.9rem;
    }
    .conflict-panel .btn-primary { margin-top: 0.5rem; }
    .session-list { list-style: none; margin: 0 0 1rem; padding: 0; }
    .session-row {
      display: flex; align-items: center; justify-content: space-between; gap: 0.75rem;
      padding: 0.6rem 0; border-bottom: 1px solid var(--border);
    }
    .session-info { display: flex; flex-direction: column; font-size: 0.85rem; }
    .session-info small { color: var(--muted); }
    @media (max-width: 480px) {
      .login-wrap { padding: var(--space-4) var(--space-3); }
      .login-card { padding: var(--space-5) var(--space-4); }
    }
  `]
})
export class LoginComponent implements OnInit {
  private auth = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  protected readonly i18n = inject(I18nService);

  readonly step = signal<'credentials' | 'twofactor'>('credentials');
  readonly loading = signal(false);
  /**
   * The current error: a translation key for messages this page writes, or the server's own text
   * (`text`), shown as sent. A key is stored rather than its text so a language switch re-renders it.
   */
  readonly errorMessage = signal<{ key?: string; text?: string } | null>(null);
  /** True while we silently test the shared SSO cookie; avoids flashing the form for signed-in users. */
  readonly checking = signal(true);
  readonly showPassword = signal(false);
  readonly capsLock = signal(false);

  private readonly codeInput = viewChild<ElementRef<HTMLInputElement>>('codeInput');

  constructor() {
    // `autofocus` only fires on the first render of a page. The code field appears later, after the
    // password step, so focus it explicitly — otherwise the user has to click into it.
    effect(() => {
      const input = this.codeInput();
      if (input && this.step() === 'twofactor') queueMicrotask(() => input.nativeElement.focus());
    });
  }

  /** Warn about Caps Lock while typing a password — the commonest cause of "Invalid credentials". */
  checkCaps(event: KeyboardEvent): void {
    this.capsLock.set(!!event.getModifierState?.('CapsLock'));
  }

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    const twoFactorToken = params.get('twoFactorToken');
    const socialError = params.get('socialError');
    const errorParam = params.get('error');

    if (errorParam === 'mobile_only') {
      this.errorMessage.set({ key: 'admin.login.error.mobileOnly' });
      this.checking.set(false);
      return;
    }

    // Returning from the GitHub social-login redirect: either straight into the (always-mandatory)
    // 2FA step, or a plain-language reason it didn't go through. Either way, skip the silent SSO
    // cookie check below — we already know the answer from the URL, no need to guess first.
    if (twoFactorToken) {
      this.twoFactorToken = twoFactorToken;
      this.emailFallback.set(params.get('emailFallback')?.toLowerCase() === 'true');
      this.smsFallback.set(params.get('smsFallback')?.toLowerCase() === 'true');
      this.method.set('Totp');
      this.step.set('twofactor');
      this.checking.set(false);
      // The pending 2FA token now lives in component state; drop it (and its companions) from the
      // address bar and history entry. ?return= is kept because finish() reads it afterwards.
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { twoFactorToken: null, emailFallback: null, smsFallback: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
      return;
    }
    // Which social buttons exist is an Admin setting, so ask rather than hard-code them.
    this.auth.socialProviders().subscribe({ next: p => this.socialProviders.set(p), error: () => this.socialProviders.set([]) });

    if (socialError) {
      this.errorMessage.set({ key: SOCIAL_ERROR_KEYS.get(socialError) ?? SOCIAL_ERROR_FALLBACK_KEY });
      this.checking.set(false);
      return;
    }

    // Already signed in on another *.keshavsingh.in app? Resume silently and bounce straight
    // to ?return= — no second prompt. A 401 just means "not signed in": show the form.
    this.auth.session().subscribe({
      next: () => {
        const u = this.auth.user();
        const r = u?.roles || [];
        if (r.includes('MobileUser') && !r.includes('Admin') && !r.includes('Editor')) {
          this.auth.forceClear();
          this.errorMessage.set({ key: 'admin.login.error.mobileAccount' });
          this.checking.set(false);
          return;
        }
        this.finish();
      },
      error: () => this.checking.set(false),
    });
  }

  readonly method = signal<TwoFactorMethod>('Totp');
  readonly emailFallback = signal(false);
  readonly smsFallback = signal(false);

  /** Whether this browser can do WebAuthn at all — gates the passkey button. */
  readonly passkeySupported = isPasskeySupported();
  readonly passkeyLoading = signal(false);
  /** The buttons to draw, straight from the server — a provider an Admin switched off never appears. */
  readonly socialProviders = signal<SocialProvider[]>([]);
  /** Key of the provider currently being redirected to, or null. */
  readonly socialLoading = signal<string | null>(null);

  email = '';
  password = '';
  code = '';
  private twoFactorToken = '';

  /** Which site is signing in ("admin", "content-blog", "ghar-ledger", ...), from ?app= — sibling
   *  apps append this when redirecting here. Defaults to "admin" for this app's own panel. */
  private appKey(): string {
    return this.route.snapshot.queryParamMap.get('app') || 'admin';
  }

  readonly sessionConflict = signal<{ ticket: string; sessions: SessionConflictInfo[] } | null>(null);
  readonly removedSessionCount = signal<number | null>(null);

  confirmSessionRemoval(): void {
    const conflict = this.sessionConflict();
    if (!conflict) return;
    this.loading.set(true);
    this.errorMessage.set(null);
    this.auth.confirmSession(conflict.ticket, { revokeAllOthers: true }).subscribe({
      next: () => {
        this.loading.set(false);
        this.sessionConflict.set(null);
        this.removedSessionCount.set(conflict.sessions.length);
      },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        this.errorMessage.set(this.messageFrom(err, 'admin.login.error.sessionExpired'));
        this.sessionConflict.set(null);
      },
    });
  }

  cancelSessionConflict(): void {
    this.sessionConflict.set(null);
    this.loading.set(false);
  }

  methodLabel(): string {
    switch (this.method()) {
      case 'BackupCode': return this.i18n.t('admin.login.method.backupCode');
      case 'Email': return this.i18n.t('admin.login.method.email');
      case 'Sms': return this.i18n.t('admin.login.method.sms');
      default: return this.i18n.t('admin.login.method.totp');
    }
  }

  submitCredentials(): void {
    if (!this.email || !this.password) return;
    this.loading.set(true);
    this.errorMessage.set(null);
    this.auth.login(this.email, this.password, this.appKey()).subscribe({
      next: res => {
        this.loading.set(false);
        if (res.requiresSessionConfirmation && res.sessionConfirmationTicket) {
          this.sessionConflict.set({ ticket: res.sessionConfirmationTicket, sessions: res.conflictingSessions ?? [] });
        } else if (res.twoFactorRequired && res.twoFactorToken) {
          this.twoFactorToken = res.twoFactorToken;
          this.emailFallback.set(res.emailFallbackAvailable);
          this.smsFallback.set(res.smsFallbackAvailable);
          this.method.set('Totp');
          this.step.set('twofactor');
        } else if (res.session) {
          this.finish();
        }
      },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        this.errorMessage.set(this.messageFrom(err, 'admin.login.error.invalidCredentials'));
      },
    });
  }

  submitTwoFactor(): void {
    if (!this.code) return;
    this.loading.set(true);
    this.errorMessage.set(null);
    this.auth.verifyTwoFactor(this.twoFactorToken, this.code.trim(), this.method()).subscribe({
      next: res => {
        this.loading.set(false);
        if (res.requiresSessionConfirmation && res.sessionConfirmationTicket) {
          this.sessionConflict.set({ ticket: res.sessionConfirmationTicket, sessions: res.conflictingSessions ?? [] });
        } else {
          this.finish();
        }
      },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        this.errorMessage.set(this.messageFrom(err, 'admin.login.error.invalidCode'));
      },
    });
  }

  /**
   * Usernameless passkey sign-in: ask the server for assertion options, run the WebAuthn ceremony,
   * then hand the signed assertion back. On success the SSO cookie is set and we finish like any
   * other login. Cancellations surface as a gentle message, not an error.
   */
  async signInWithPasskey(): Promise<void> {
    this.passkeyLoading.set(true);
    this.errorMessage.set(null);
    try {
      const begin = await firstValueFrom(this.auth.passkeyLoginBegin());
      const assertion = await getPasskeyAssertion(begin.options as unknown as ServerCredentialOptions);
      await firstValueFrom(this.auth.passkeyLoginComplete(begin.handle, assertion));
      this.finish();
    } catch (err) {
      if (err instanceof HttpErrorResponse) {
        this.errorMessage.set(this.messageFrom(err, 'admin.login.error.passkeyFailed'));
      } else {
        this.errorMessage.set({ key: passkeyErrorKey(err, 'admin.login.error.passkeyFailed') });
      }
    } finally {
      this.passkeyLoading.set(false);
    }
  }

  useMethod(method: TwoFactorMethod): void {
    this.method.set(method);
    this.code = '';
    this.errorMessage.set(null);
    queueMicrotask(() => this.codeInput()?.nativeElement.focus());
  }

  providerIcon(key: string): string {
    return key === 'linkedin' ? '🔗' : '⬛';
  }

  /** Full-page redirect to the provider — never an XHR/fetch of the returned URL. */
  signInWithProvider(provider: string): void {
    this.socialLoading.set(provider);
    this.errorMessage.set(null);
    this.auth.startSocialLogin(provider, this.appKey(), this.route.snapshot.queryParamMap.get('return')).subscribe({
      next: res => { window.location.href = res.authorizeUrl; },
      error: (err: HttpErrorResponse) => {
        this.socialLoading.set(null);
        this.errorMessage.set(this.messageFrom(err, 'admin.login.error.socialFailed'));
      },
    });
  }

  sendEmail(): void {
    this.auth.sendEmailOtp(this.twoFactorToken).subscribe({
      next: () => { this.useMethod('Email'); this.errorMessage.set(null); },
      error: () => this.errorMessage.set({ key: 'admin.login.error.emailCodeFailed' }),
    });
  }

  sendSms(): void {
    this.auth.sendSmsOtp(this.twoFactorToken).subscribe({
      next: () => { this.useMethod('Sms'); this.errorMessage.set(null); },
      error: () => this.errorMessage.set({ key: 'admin.login.error.smsCodeFailed' }),
    });
  }

  reset(): void {
    this.showPassword.set(false);
    this.step.set('credentials');
    this.code = '';
    this.twoFactorToken = '';
    this.errorMessage.set(null);
  }

  finish(): void {
    const u = this.auth.user();
    const r = u?.roles || [];
    if (r.includes('MobileUser') && !r.includes('Admin') && !r.includes('Editor')) {
      this.auth.forceClear();
      this.errorMessage.set({ key: 'admin.login.error.mobileAccount' });
      return;
    }

    const returnUrl = this.route.snapshot.queryParamMap.get('return');
    if (returnUrl) {
      // Internal path — stay in this SPA. Reject protocol-relative ("//host") values.
      if (returnUrl.startsWith('/') && !returnUrl.startsWith('//')) { this.router.navigateByUrl(returnUrl); return; }
      // Cross-app return — only to an allowlisted keshavsingh.in origin (open-redirect guard).
      if (this.isAllowedExternal(returnUrl)) { window.location.href = returnUrl; return; }
    }
    this.router.navigateByUrl('/');
  }

  /**
   * Allowlist: same host (dev) or any keshavsingh.in subdomain over https. Never an arbitrary
   * origin, never plain http off the current host, and never the API origin itself — the API
   * serves the anonymous /s/{code} short-link redirector, so allowing it would chain into an open
   * redirect. ?return= should only ever point at an SPA.
   */
  private isAllowedExternal(url: string): boolean {
    try {
      const u = new URL(url);
      const host = u.hostname;
      const sameHostHttp = u.protocol === 'http:' && host === window.location.hostname;
      if (u.protocol !== 'https:' && !sameHostHttp) return false;
      if (u.origin === new URL(environment.apiUrl).origin) return false;
      return host === window.location.hostname
        || host === 'keshavsingh.in'
        || host.endsWith('.keshavsingh.in');
    } catch {
      return false;
    }
  }

  /** The error to show: the server's own message when it sent one, else this page's translated fallback. */
  private messageFrom(err: HttpErrorResponse, fallbackKey: string): { key?: string; text?: string } {
    return typeof err.error?.error === 'string' ? { text: err.error.error } : { key: fallbackKey };
  }

  /** The current error in the active language. */
  errorText(): string {
    const e = this.errorMessage();
    if (!e) return '';
    return e.key ? this.i18n.t(e.key) : (e.text ?? '');
  }
}
