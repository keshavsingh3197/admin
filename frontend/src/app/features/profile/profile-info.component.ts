import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '../../core/services/auth.service';
import { UsersService } from '../../core/services/users.service';
import { UserListItem } from '../../core/models/user.models';
import { AvatarComponent } from '../../shared/avatar.component';
import { LoadingStateComponent } from '../../shared/loading-state.component';
import { I18nService } from '../../core/services/i18n.service';

const MAX_AVATAR_BYTES = 3 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

/**
 * "Profile info" tab of the Profile page: the picture and the basics (display name, username, phone).
 * Password/2FA and active sessions are their own tabs — this one is just who-you-are, not security.
 */
@Component({
  selector: 'app-profile-info',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, AvatarComponent, LoadingStateComponent],
  template: `
    <div class="wrap">
      <!-- Polite for success, assertive (alert) for failures — and always present, so the first
           message is announced rather than inserted into a region the reader has not seen yet. -->
      <div class="msg-slot" [attr.role]="ok() ? 'status' : 'alert'" aria-live="polite">
        @if (message()) {
          <div class="banner" [class.ok]="ok()">
            <span aria-hidden="true">{{ ok() ? '✓' : '⚠' }}</span>
            <span class="grow">{{ messageText() }}</span>
            <button type="button" class="banner-x" (click)="message.set(null)"
                    [attr.aria-label]="i18n.t('admin.common.dismissMessage')" [title]="i18n.t('common.actions.dismiss')">✕</button>
          </div>
        }
      </div>

      @if (me(); as user) {
        <section class="card avatar-card" aria-labelledby="pic-title">
          <app-avatar [userId]="user.id" [displayName]="user.displayName" [hasAvatar]="user.hasAvatar" [size]="88" />
          <div class="avatar-actions">
            <h2 id="pic-title" class="section-title">{{ i18n.t('admin.profile.picture') }}</h2>
            <div class="row">
              <button class="btn-secondary" type="button" [class.btn-spin]="avatarBusy()" [disabled]="avatarBusy()"
                      [attr.aria-busy]="avatarBusy()" (click)="fileInput.click()">
                {{ i18n.t(user.hasAvatar ? 'admin.profile.changePicture' : 'admin.profile.uploadPicture') }}
              </button>
              @if (user.hasAvatar) {
                <button class="btn-link danger" type="button" [disabled]="avatarBusy()" (click)="removeAvatar()">{{ i18n.t('admin.profile.removePicture') }}</button>
              }
            </div>
            <input #fileInput type="file" accept="image/png,image/jpeg,image/webp,image/gif" class="hidden-input"
                   tabindex="-1" aria-hidden="true" (change)="onFileSelected($event)" />
            <p class="hint">{{ i18n.t('admin.profile.pictureHint') }}</p>
          </div>
        </section>

        <form class="card" #f="ngForm" (ngSubmit)="save()" novalidate aria-labelledby="basics-title">
          <h2 id="basics-title" class="section-title">{{ i18n.t('admin.profile.basics') }}</h2>

          <div class="form-grid">
            <div class="field span-all">
              <label class="field-label" for="pi-name">{{ i18n.t('admin.profile.displayName') }} <span class="req" aria-hidden="true">*</span></label>
              <input id="pi-name" class="input" type="text" name="displayName" maxlength="120" required
                     autocomplete="name" #nameCtl="ngModel"
                     [attr.aria-invalid]="nameCtl.invalid && nameCtl.touched"
                     [attr.aria-describedby]="nameCtl.invalid && nameCtl.touched ? 'pi-name-err' : null"
                     [(ngModel)]="draft.displayName" [disabled]="busy()" />
              @if (nameCtl.invalid && nameCtl.touched) {
                <span class="field-error" id="pi-name-err">{{ i18n.t('admin.profile.displayNameRequired') }}</span>
              }
            </div>

            <div class="field">
              <label class="field-label" for="pi-user">{{ i18n.t('admin.profile.username') }} <span class="optional">({{ i18n.t('common.label.optional') }})</span></label>
              <input id="pi-user" class="input" type="text" name="username" maxlength="60" [placeholder]="i18n.t('admin.profile.none')"
                     autocomplete="username" autocapitalize="off" spellcheck="false"
                     [(ngModel)]="draft.username" [disabled]="busy()" />
            </div>

            <div class="field">
              <label class="field-label" for="pi-phone">{{ i18n.t('admin.profile.phone') }} <span class="optional">({{ i18n.t('common.label.optional') }})</span></label>
              <input id="pi-phone" class="input" type="tel" name="phone" maxlength="20" placeholder="+15551234567"
                     autocomplete="tel" inputmode="tel" aria-describedby="pi-phone-hint"
                     [(ngModel)]="draft.phoneNumber" [disabled]="busy()" />
              <span class="field-hint" id="pi-phone-hint">{{ i18n.t('admin.profile.phoneHint') }}</span>
            </div>

            <div class="field span-all">
              <label class="field-label" for="pi-email">{{ i18n.t('common.label.email') }}</label>
              <input id="pi-email" class="input" type="email" [value]="user.email" disabled aria-describedby="pi-email-hint" />
              <span class="field-hint" id="pi-email-hint">{{ i18n.t('admin.profile.emailHint') }}</span>
            </div>
          </div>

          <div class="form-actions">
            <button class="btn-primary" [class.btn-spin]="busy()" type="submit"
                    [disabled]="busy() || !isDirty() || !draft.displayName.trim()" [attr.aria-busy]="busy()">
              {{ i18n.t(busy() ? 'admin.common.saving' : 'admin.common.saveChanges') }}
            </button>
            @if (isDirty() && !busy()) {
              <button class="btn-ghost" type="button" (click)="resetDraft()">{{ i18n.t('admin.common.discardChanges') }}</button>
              <span class="hint unsaved">{{ i18n.t('admin.common.unsavedChanges') }}</span>
            }
          </div>
        </form>
      } @else if (loadFailed()) {
        <div class="error-state" role="alert">
          <span class="state-icon" aria-hidden="true">⚠️</span>
          <p class="state-title">{{ i18n.t('admin.profile.loadFailed') }}</p>
          <p>{{ i18n.t('admin.common.checkConnection') }}</p>
          <button type="button" class="btn-secondary" (click)="retry()">{{ i18n.t('common.actions.retry') }}</button>
        </div>
      } @else {
        <app-loading-state mode="list" [count]="3" [title]="i18n.t('admin.profile.loading')" />
      }
    </div>
  `,
  styles: [`
    .wrap { max-width: 640px; display: grid; gap: var(--space-4); }
    .msg-slot:empty { display: none; }
    .avatar-card { display: flex; gap: var(--space-5); align-items: center; flex-wrap: wrap; }
    .avatar-actions { display: grid; gap: var(--space-2); justify-items: start; }
    .avatar-actions .section-title { margin: 0; }
    .hidden-input { display: none; }
    .card { padding: var(--space-5); }
    .form-grid { gap: var(--space-4) var(--space-4); }
    .hint { margin: 0; }
    .unsaved { color: var(--warning); }
    .banner-x {
      display: inline-grid; place-items: center; width: 1.75rem; height: 1.75rem; padding: 0;
      border: 0; border-radius: var(--radius-sm); background: transparent; color: inherit; cursor: pointer;
    }
    .banner-x:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
    @media (max-width: 480px) { .avatar-card { justify-content: center; text-align: center; } .avatar-actions { justify-items: center; } }
  `],
})
export class ProfileInfoComponent implements OnInit {
  private auth = inject(AuthService);
  private users = inject(UsersService);
  protected readonly i18n = inject(I18nService);

  readonly me = signal<UserListItem | null>(null);
  readonly busy = signal(false);
  readonly avatarBusy = signal(false);
  /** A translation key for this page's own messages, or the server's text (`text`), shown as sent. */
  readonly message = signal<{ key?: string; text?: string } | null>(null);
  readonly ok = signal(false);
  /** The profile fetch failed — show a retry instead of a spinner that never ends. */
  readonly loadFailed = signal(false);

  draft = { displayName: '', username: '', phoneNumber: '' };

  ngOnInit(): void {
    this.load();
  }

  private load(): void {
    this.loadFailed.set(false);
    this.users.me().subscribe({
      next: user => {
        this.me.set(user);
        this.resetDraft();
      },
      error: () => this.loadFailed.set(true),
    });
  }

  retry(): void {
    this.message.set(null);
    this.load();
  }

  /** True when the form differs from what the server last returned — gates Save and shows Discard. */
  isDirty(): boolean {
    const user = this.me();
    if (!user) return false;
    return this.draft.displayName.trim() !== user.displayName
      || this.draft.username.trim() !== (user.username ?? '')
      || this.draft.phoneNumber.trim() !== (user.phoneNumber ?? '');
  }

  resetDraft(): void {
    const user = this.me();
    if (!user) return;
    this.draft = { displayName: user.displayName, username: user.username ?? '', phoneNumber: user.phoneNumber ?? '' };
  }

  save(): void {
    if (!this.draft.displayName.trim() || this.busy()) return;
    this.busy.set(true);
    this.message.set(null);
    this.users.updateMyProfile({
      displayName: this.draft.displayName.trim(),
      username: this.draft.username.trim() || null,
      phoneNumber: this.draft.phoneNumber.trim() || null,
    }).subscribe({
      next: user => {
        this.busy.set(false);
        this.me.set(user);
        this.resetDraft();
        this.auth.applyProfilePatch({ displayName: user.displayName, username: user.username });
        this.ok.set(true);
        this.message.set({ key: 'admin.profile.saved' });
      },
      error: (err: HttpErrorResponse) => { this.busy.set(false); this.fail(err, 'admin.profile.saveFailed'); },
    });
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    if (file.size > MAX_AVATAR_BYTES) { this.fail(null, 'admin.profile.imageTooLarge'); return; }
    if (!ALLOWED_TYPES.has(file.type)) { this.fail(null, 'admin.profile.imageType'); return; }

    this.avatarBusy.set(true);
    this.message.set(null);
    this.users.uploadMyAvatar(file).subscribe({
      next: user => {
        this.avatarBusy.set(false);
        this.me.set(user);
        this.auth.applyProfilePatch({ hasAvatar: true });
        this.ok.set(true);
        this.message.set({ key: 'admin.profile.pictureUpdated' });
      },
      error: (err: HttpErrorResponse) => { this.avatarBusy.set(false); this.fail(err, 'admin.profile.uploadFailed'); },
    });
  }

  removeAvatar(): void {
    if (!confirm(this.i18n.t('admin.profile.confirmRemove'))) return;
    this.avatarBusy.set(true);
    this.users.removeMyAvatar().subscribe({
      next: user => {
        this.avatarBusy.set(false);
        this.me.set(user);
        this.auth.applyProfilePatch({ hasAvatar: false });
        this.ok.set(true);
        this.message.set({ key: 'admin.profile.pictureRemoved' });
      },
      error: (err: HttpErrorResponse) => { this.avatarBusy.set(false); this.fail(err, 'admin.profile.removeFailed'); },
    });
  }

  /** The current message in the active language. */
  messageText(): string {
    const m = this.message();
    if (!m) return '';
    return m.key ? this.i18n.t(m.key) : (m.text ?? '');
  }

  private fail(err: HttpErrorResponse | null, fallbackKey: string): void {
    this.ok.set(false);
    this.message.set(typeof err?.error?.error === 'string' ? { text: err.error.error } : { key: fallbackKey });
  }
}
