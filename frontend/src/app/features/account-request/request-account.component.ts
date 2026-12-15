import { Component, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AccountRequestsService } from '../../core/services/account-requests.service';
import { I18nService } from '../../core/services/i18n.service';
import { LanguagePickerComponent } from '../../shared/language-picker.component';

/**
 * The public "request an account" form.
 *
 * Nobody self-registers here: submitting this creates an application, not an account, and no sign-in
 * is possible until an admin approves it. The password chosen now is hashed immediately and carried
 * over on approval, which is what lets the whole flow work without an outbound mail path.
 *
 * The confirmation is identical whatever the server found — including for an address that already
 * has an account — so the form cannot be used to discover who has one.
 */
@Component({
  selector: 'app-request-account',
  imports: [FormsModule, RouterLink, LanguagePickerComponent],
  template: `
    <div class="request-wrap">
      <div class="request-card">
        <div class="request-top">
          <h1 class="request-title">{{ i18n.t('admin.requestAccount.title') }}</h1>
          <app-language-picker [compact]="true" />
        </div>
        <p class="request-sub">{{ i18n.t('admin.requestAccount.subtitle') }}</p>

        @if (sent()) {
          <div class="banner ok sent" role="status" #sentBanner tabindex="-1">
            <span class="sent-icon" aria-hidden="true">✓</span>
            <div>
              <p><strong>{{ i18n.t('admin.requestAccount.sent') }}</strong></p>
              <p>{{ i18n.t('admin.requestAccount.sentBody') }}</p>
            </div>
          </div>
          <a class="back" routerLink="/login">← {{ i18n.t('admin.requestAccount.backToSignIn') }}</a>
        } @else {

          <div class="error-slot" role="alert">
            @if (errorMessage()) {
              <div class="banner"><span aria-hidden="true">⚠</span> {{ i18n.t(errorMessage()!) }}</div>
            }
          </div>

          <form #f="ngForm" (ngSubmit)="submit()" novalidate [attr.aria-busy]="loading()">
            <div class="field">
              <label class="field-label" for="ra-name">{{ i18n.t('admin.requestAccount.name') }} <span class="req" aria-hidden="true">*</span></label>
              <input id="ra-name" type="text" name="displayName" autocomplete="name" maxlength="120" required
                     #nameCtl="ngModel" [(ngModel)]="displayName" [disabled]="loading()"
                     [attr.aria-invalid]="showError(nameCtl.touched, !displayName.trim())"
                     [attr.aria-describedby]="showError(nameCtl.touched, !displayName.trim()) ? 'ra-name-err' : null" />
              @if (showError(nameCtl.touched, !displayName.trim())) {
                <span class="field-error" id="ra-name-err">{{ i18n.t('admin.requestAccount.nameRequired') }}</span>
              }
            </div>

            <div class="field">
              <label class="field-label" for="ra-email">{{ i18n.t('common.label.email') }} <span class="req" aria-hidden="true">*</span></label>
              <input id="ra-email" type="email" name="email" autocomplete="email" maxlength="256" required
                     inputmode="email" autocapitalize="off" spellcheck="false"
                     #emailCtl="ngModel" [(ngModel)]="email" [disabled]="loading()"
                     [attr.aria-invalid]="showError(emailCtl.touched, !emailValid())"
                     [attr.aria-describedby]="showError(emailCtl.touched, !emailValid()) ? 'ra-email-err' : null" />
              @if (showError(emailCtl.touched, !emailValid())) {
                <span class="field-error" id="ra-email-err">
                  {{ i18n.t(email.trim() ? 'admin.requestAccount.emailInvalid' : 'admin.requestAccount.emailRequired') }}
                </span>
              }
            </div>

            <div class="field">
              <label class="field-label" for="ra-password">{{ i18n.t('admin.requestAccount.password') }} <span class="req" aria-hidden="true">*</span></label>
              <span class="input-affix">
                <input id="ra-password" [type]="showPassword() ? 'text' : 'password'" name="password"
                       autocomplete="new-password" minlength="12" maxlength="256" required
                       #pwCtl="ngModel" [(ngModel)]="password" [disabled]="loading()"
                       [attr.aria-invalid]="showError(pwCtl.touched, password.length < minPassword)"
                       aria-describedby="ra-password-hint" />
                <button type="button" class="affix-btn" (click)="showPassword.set(!showPassword())"
                        [attr.aria-pressed]="showPassword()" aria-controls="ra-password"
                        [attr.aria-label]="i18n.t(showPassword() ? 'admin.login.hidePassword' : 'admin.login.showPassword')">
                  {{ i18n.t(showPassword() ? 'admin.login.hide' : 'admin.login.show') }}
                </button>
              </span>
              <span class="field-hint pw-hint" id="ra-password-hint"
                    [class.met]="password.length >= minPassword"
                    [class.bad]="showError(pwCtl.touched, password.length < minPassword)">
                <span aria-hidden="true">{{ password.length >= minPassword ? '✓' : '•' }}</span>
                {{ i18n.t('admin.requestAccount.passwordHint', { min: i18n.formatNumber(minPassword), length: i18n.formatNumber(password.length) }) }}
              </span>
            </div>

            <div class="field">
              <label class="field-label" for="ra-reason">{{ i18n.t('admin.requestAccount.reason') }} <span class="optional">({{ i18n.t('common.label.optional') }})</span></label>
              <textarea id="ra-reason" name="reason" rows="3" maxlength="1000" aria-describedby="ra-reason-count"
                        [(ngModel)]="reason" [disabled]="loading()"></textarea>
              <span class="field-hint counter" id="ra-reason-count">{{ i18n.formatNumber(reason.length) }}/{{ i18n.formatNumber(1000) }}</span>
            </div>

            <button class="btn-primary btn-block submit" [class.btn-spin]="loading()" type="submit"
                    [disabled]="loading()" [attr.aria-busy]="loading()">
              {{ i18n.t(loading() ? 'admin.requestAccount.sending' : 'admin.requestAccount.submit') }}
            </button>
          </form>

          <a class="back" routerLink="/login">← {{ i18n.t('admin.requestAccount.backToSignIn') }}</a>
        }
      </div>
    </div>
  `,
  styles: [`
    /* Same doorway as login.component.ts: a centred card on the bare page background. */
    .request-wrap { display: flex; justify-content: center; align-items: flex-start; min-height: 100vh; padding: var(--space-7) var(--space-4); }
    .request-card {
      width: 100%; max-width: 440px; background: var(--surface); color: var(--text);
      border: 1px solid var(--border); border-radius: var(--radius-lg); padding: var(--space-6); box-shadow: var(--shadow-md);
    }
    .request-top { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
    .request-title { margin: 0 0 var(--space-1); font-size: var(--text-xl); }
    .request-sub { margin: 0 0 var(--space-5); color: var(--muted); font-size: var(--text-base); line-height: 1.5; }

    .field { margin-bottom: var(--space-4); }
    .field input, .field textarea { font-size: var(--text-md); }
    .field textarea { resize: vertical; min-height: 5rem; }
    .counter { text-align: right; }

    .pw-hint { display: flex; gap: var(--space-1); align-items: baseline; }
    .pw-hint.met { color: var(--success); }
    .pw-hint.bad { color: var(--danger); }

    .error-slot:empty { display: none; }
    .error-slot { margin-bottom: var(--space-4); }

    .submit { padding-block: 0.65rem; font-size: var(--text-md); }

    .sent { align-items: flex-start; }
    .sent:focus { outline: none; }
    .sent p { margin: 0 0 var(--space-1); }
    .sent p:last-child { margin-bottom: 0; }
    .sent-icon { font-weight: 700; }

    .back { display: inline-block; margin-top: var(--space-5); color: var(--muted); font-size: var(--text-sm); }
    .back:hover { color: var(--brand); }

    @media (max-width: 480px) {
      .request-wrap { padding: var(--space-4) var(--space-3); }
      .request-card { padding: var(--space-5) var(--space-4); }
    }
  `]
})
export class RequestAccountComponent {
  displayName = '';
  email = '';
  password = '';
  reason = '';

  readonly loading = signal(false);
  readonly sent = signal(false);
  /** A translation key, so a language switch re-renders the error. */
  readonly errorMessage = signal<string | null>(null);
  readonly showPassword = signal(false);
  /** Set by a submit attempt, so every field reports what is missing at once — not only touched ones. */
  readonly submitted = signal(false);
  readonly minPassword = 12;

  private readonly requests = inject(AccountRequestsService);
  protected readonly i18n = inject(I18nService);
  private readonly sentBanner = viewChild<ElementRef<HTMLElement>>('sentBanner');

  constructor() {
    // The form is replaced by the confirmation; move focus to it so a keyboard or screen-reader user
    // is not left on a button that no longer exists.
    effect(() => {
      const banner = this.sentBanner();
      if (banner) queueMicrotask(() => banner.nativeElement.focus());
    });
  }

  emailValid(): boolean {
    const e = this.email.trim();
    return e.length > 3 && e.includes('@');
  }

  isValid(): boolean {
    return this.displayName.trim().length > 0
      && this.emailValid()
      && this.password.length >= this.minPassword;
  }

  /** A field shows its error once it has been left, or once the user has tried to submit. */
  showError(touched: boolean | null, invalid: boolean): boolean {
    return invalid && (!!touched || this.submitted());
  }

  submit(): void {
    if (this.loading()) return;
    this.submitted.set(true);
    if (!this.isValid()) {
      // Put the cursor on the first field that needs attention.
      queueMicrotask(() => document.querySelector<HTMLElement>('.request-card [aria-invalid="true"]')?.focus());
      return;
    }

    this.loading.set(true);
    this.errorMessage.set(null);

    this.requests.submit({
      email: this.email.trim(),
      displayName: this.displayName.trim(),
      password: this.password,
      reason: this.reason.trim() || undefined,
    }).subscribe({
      // The server's confirmation is deliberately the same for every outcome, so this page shows its
      // own translated copy of it rather than the server's English text.
      next: () => {
        // Clear the password from the component the moment it is no longer needed.
        this.password = '';
        this.sent.set(true);
        this.loading.set(false);
      },
      error: (err: HttpErrorResponse) => {
        this.errorMessage.set(err.status === 429
          ? 'admin.requestAccount.tooMany'
          : 'admin.requestAccount.failed');
        this.loading.set(false);
      },
    });
  }
}
