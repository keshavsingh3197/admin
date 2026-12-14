import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import {
  ConfirmTwoFactorDeviceEnrollmentResponse,
  PasskeyListItem,
  StartTwoFactorDeviceEnrollmentResponse,
  TwoFactorDevice,
} from '../../core/models/auth.models';
import { createPasskey, createPasskeyErrorMessage, isPasskeySupported, ServerCredentialOptions } from '../../core/services/webauthn';

/**
 * Self-service account security for the signed-in identity: change password and manage the
 * authenticator (TOTP) second factor. Backed by the shared bearer surface (/api/auth/*), which
 * the admin backend already exposes — no new endpoints needed.
 */
@Component({
  selector: 'app-security',
  imports: [FormsModule, DatePipe],
  template: `
    <div class="page">
      <header class="page-head">
        <h1 class="page-title">Security &amp; 2FA</h1>
        <p class="subtitle">Your password, authenticator devices and passkeys for this account.</p>
        <ul class="overview" aria-label="Security overview">
          <li><span class="status" [class.ok]="twoFactorEnabledView()" [class.warn]="!twoFactorEnabledView()">{{ twoFactorEnabledView() ? 'Two-factor on' : 'Two-factor off' }}</span></li>
          <li><span class="status neutral">{{ twoFactorDevices().length }} authenticator{{ twoFactorDevices().length === 1 ? '' : 's' }}</span></li>
          <li><span class="status neutral">{{ passkeys().length }} passkey{{ passkeys().length === 1 ? '' : 's' }}</span></li>
        </ul>
      </header>

      <!-- Change password -->
      <section class="card" aria-labelledby="sec-pw-title">
        <h2 id="sec-pw-title">Change password</h2>
        <div aria-live="polite">
          @if (pwMessage()) { <div class="banner" [class.ok]="pwOk()">{{ pwMessage() }}</div> }
        </div>
        <form class="form" (ngSubmit)="changePassword()" novalidate>
          <div class="field">
            <label class="field-label" for="sec-cur">Current password <span class="req" aria-hidden="true">*</span></label>
            <input id="sec-cur" class="input" type="password" name="cur" autocomplete="current-password"
                   [(ngModel)]="currentPassword" [disabled]="pwLoading()" required />
          </div>
          <div class="field">
            <label class="field-label" for="sec-new">New password <span class="req" aria-hidden="true">*</span></label>
            <input id="sec-new" class="input" type="password" name="new" autocomplete="new-password"
                   [(ngModel)]="newPassword" #newCtl="ngModel" [disabled]="pwLoading()" required
                   [attr.aria-invalid]="newCtl.touched && newPassword.length < 12" aria-describedby="sec-new-hint" />
            <span id="sec-new-hint" class="hint" [class.field-error]="newCtl.touched && newPassword.length < 12">At least 12 characters ({{ newPassword.length }}/12).</span>
          </div>
          <div class="field">
            <label class="field-label" for="sec-conf">Confirm new password <span class="req" aria-hidden="true">*</span></label>
            <input id="sec-conf" class="input" type="password" name="conf" autocomplete="new-password"
                   [(ngModel)]="confirmPassword" #confCtl="ngModel" [disabled]="pwLoading()" required
                   [attr.aria-invalid]="confCtl.touched && confirmPassword !== newPassword" aria-describedby="sec-conf-err" />
            @if (confCtl.touched && confirmPassword && confirmPassword !== newPassword) { <span id="sec-conf-err" class="field-error">The passwords don’t match.</span> }
          </div>
          <div>
            <button class="btn-primary" [class.btn-spin]="pwLoading()" type="submit"
                    [disabled]="pwLoading() || !currentPassword || newPassword.length < 12 || newPassword !== confirmPassword">
              {{ pwLoading() ? 'Saving…' : 'Update password' }}
            </button>
          </div>
        </form>
      </section>

      <!-- Two-factor -->
      <section class="card" aria-labelledby="sec-2fa-title">
        <div class="section-head">
          <h2 id="sec-2fa-title">Two-factor authentication</h2>
          <span class="count">{{ twoFactorDevices().length }} / {{ twoFactorMaxDevices() }} devices</span>
        </div>
        <p class="muted intro">A 6-digit code from an authenticator app is asked for after your password.</p>
        <div aria-live="polite">
          @if (twoFaMessage()) { <div class="banner" [class.ok]="twoFaOk()">{{ twoFaMessage() }}</div> }
        </div>

        @if (backupCodes(); as codes) {
          <div class="codes-box" role="region" aria-labelledby="sec-codes-title">
            <p id="sec-codes-title" class="codes-title">Two-factor is enabled. Save these one-time backup codes now — they are shown once:</p>
            <ul class="codes">@for (c of codes; track c) { <li>{{ c }}</li> }</ul>
            <div class="code-actions">
              <button class="btn-secondary" type="button" (click)="copyCodes(codes)">
                {{ copied() ? '✓ Copied' : 'Copy codes' }}
              </button>
              <button class="btn-secondary" type="button" (click)="downloadCodes(codes)">Download .txt</button>
              <span class="sr-only" aria-live="polite">{{ copied() ? 'Backup codes copied to the clipboard.' : '' }}</span>
            </div>
            <p class="hint">Store them in a password manager or print them. Each code works once if you lose your authenticator.</p>
          </div>
        }

        @if (!twoFactorLoaded()) {
          <p class="muted" role="status">Loading authenticator devices…</p>
        } @else if (twoFactorDevices().length > 0) {
          <ul class="pk-list" aria-label="Authenticator devices">
            @for (d of twoFactorDevices(); track d.id) {
              <li class="pk-row">
                <span class="pk-icon" aria-hidden="true">📱</span>
                <span class="pk-meta">
                  <strong>{{ d.name }}</strong>
                  <small>{{ d.deviceType }} · added {{ d.createdAt | date:'mediumDate' }}@if (d.lastUsedAt) { · last used {{ d.lastUsedAt | date:'mediumDate' }} }</small>
                </span>

                @if (twoFactorRemovingId() !== d.id) {
                  <span class="pk-actions">
                    <button class="btn-link" type="button" [attr.aria-expanded]="twoFactorDetailsId() === d.id" [attr.aria-label]="(twoFactorDetailsId() === d.id ? 'Hide details for ' : 'Show details for ') + d.name" (click)="toggleTwoFactorDetails(d.id)">
                      {{ twoFactorDetailsId() === d.id ? 'Hide' : 'Details' }}
                    </button>
                    <button class="btn-link danger" type="button" [disabled]="twoFaLoading()" [attr.aria-label]="'Remove ' + d.name" (click)="startRemoveTwoFactorDevice(d.id)">Remove</button>
                  </span>
                }

                @if (twoFactorDetailsId() === d.id && twoFactorRemovingId() !== d.id) {
                  <dl class="pk-details">
                    <dt>Type</dt><dd>{{ d.deviceType }}</dd>
                    <dt>Registered from</dt><dd>{{ d.createdFromOrigin || 'Unknown origin' }}</dd>
                    <dt>Device/browser</dt><dd>{{ d.createdFromDevice || 'Unknown device' }}</dd>
                    <dt>Added</dt><dd>{{ d.createdAt | date:'medium' }}</dd>
                    <dt>Last used</dt><dd>{{ d.lastUsedAt ? (d.lastUsedAt | date:'medium') : 'Never' }}</dd>
                  </dl>
                }

                @if (twoFactorRemovingId() === d.id) {
                  <div class="pk-confirm">
                    <label class="sr-only" for="sec-rm2fa">Confirm your password to remove {{ d.name }}</label>
                    <input id="sec-rm2fa" class="input" type="password" name="rm2fa" autocomplete="current-password"
                           placeholder="Confirm your password" [ngModelOptions]="{ standalone: true }"
                           [(ngModel)]="twoFactorRemovePassword" [disabled]="twoFaLoading()" (keydown.escape)="cancelRemoveTwoFactorDevice()" />
                    <button class="btn-danger btn-sm" type="button" [disabled]="twoFaLoading() || !twoFactorRemovePassword" (click)="removeTwoFactorDevice(d.id)">
                      {{ twoFaLoading() ? 'Removing…' : 'Remove' }}
                    </button>
                    <button class="btn-link" type="button" [disabled]="twoFaLoading()" (click)="cancelRemoveTwoFactorDevice()">Cancel</button>
                  </div>
                }
              </li>
            }
          </ul>
        }

        @if (enroll(); as data) {
          <div class="enroll">
            <p>Scan this QR code in your authenticator app, then enter the 6-digit code to register this device.</p>
            <img class="qr" [src]="data.qrCodePngDataUrl" alt="Authenticator QR code" width="200" height="200" loading="lazy" decoding="async" />
            <p class="secret">Or enter the key manually: <code>{{ data.secret }}</code></p>
            <div class="enroll-grid">
              <div class="field">
                <label class="field-label" for="sec-dname">Device name</label>
                <input id="sec-dname" class="input" type="text" name="dname" maxlength="80" placeholder="e.g. iPhone Authenticator"
                       [(ngModel)]="enrollDeviceName" [disabled]="twoFaLoading()" />
              </div>
              <div class="field">
                <label class="field-label" for="sec-dtype">Device type</label>
                <input id="sec-dtype" class="input" type="text" name="dtype" maxlength="60" placeholder="Authenticator App"
                       [(ngModel)]="enrollDeviceType" [disabled]="twoFaLoading()" />
              </div>
              <div class="field">
                <label class="field-label" for="sec-code">6-digit code <span class="req" aria-hidden="true">*</span></label>
                <input id="sec-code" class="input code-input" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="8"
                       [(ngModel)]="enrollCode" [disabled]="twoFaLoading()" (keydown.enter)="confirmEnroll()" />
              </div>
            </div>
            <div class="code-actions">
              <button class="btn-primary" [class.btn-spin]="twoFaLoading()" type="button" [disabled]="twoFaLoading() || !enrollCode" (click)="confirmEnroll()">
                {{ twoFaLoading() ? 'Confirming…' : (data.alreadyEnabled ? 'Register device' : 'Confirm &amp; enable') }}
              </button>
              <button class="btn-secondary" type="button" [disabled]="twoFaLoading()" (click)="cancelEnroll()">Cancel</button>
            </div>
          </div>
        } @else {
          @if (twoFactorDevices().length >= twoFactorMaxDevices()) {
            <p class="muted">You’ve reached the limit of {{ twoFactorMaxDevices() }} authenticator devices. Remove one to add another.</p>
          } @else if (twoFactorEnabledView()) {
            <!-- Adding a device to an account that already has 2FA reveals the account's existing
                 authenticator key, so it costs the password — the same bar as removing one. -->
            <div class="pk-confirm add">
              <label class="sr-only" for="sec-add2fa">Confirm your password to add an authenticator device</label>
              <input id="sec-add2fa" class="input" type="password" name="add2fa" autocomplete="current-password"
                     placeholder="Confirm your password" [ngModelOptions]="{ standalone: true }"
                     [(ngModel)]="enrollPassword" [disabled]="twoFaLoading()" (keydown.enter)="startEnroll()" />
              <button class="btn-primary" [class.btn-spin]="twoFaLoading()" type="button" [disabled]="twoFaLoading() || !enrollPassword" (click)="startEnroll()">
                {{ twoFaLoading() ? 'Starting…' : 'Add authenticator device' }}
              </button>
            </div>
          } @else {
            <button class="btn-primary" [class.btn-spin]="twoFaLoading()" type="button" [disabled]="twoFaLoading()" (click)="startEnroll()">
              {{ twoFaLoading() ? 'Starting…' : 'Set up authenticator' }}
            </button>
          }
        }

        @if (twoFactorEnabledView()) {
          <div class="danger-zone">
            <div class="field">
              <label class="field-label" for="sec-dpw">Disable all 2FA devices</label>
              <input id="sec-dpw" class="input" type="password" name="dpw" autocomplete="current-password" placeholder="Confirm your password"
                     [(ngModel)]="disablePassword" [disabled]="twoFaLoading()" aria-describedby="sec-dpw-hint" />
              <span id="sec-dpw-hint" class="hint">Removes every authenticator and backup code. Your account falls back to password-only sign-in.</span>
            </div>
            <div>
              <button class="btn-danger" type="button" [disabled]="twoFaLoading() || !disablePassword" (click)="disable()">
                {{ twoFaLoading() ? 'Disabling…' : 'Disable 2FA' }}
              </button>
            </div>
          </div>
        }
      </section>

      <!-- Passkeys -->
      <section class="card" aria-labelledby="sec-pk-title">
        <div class="section-head">
          <h2 id="sec-pk-title">Passkeys</h2>
          <span class="count">{{ passkeys().length }} / {{ maxPasskeys() }} devices</span>
        </div>
        <p class="muted intro">Sign in with your fingerprint, face, or device PIN — no password or code to type.
          A passkey is tied to this device (or synced by your password manager) and can't be phished.</p>

        <div aria-live="polite">
          @if (passkeyMessage()) { <div class="banner" [class.ok]="passkeyOk()">{{ passkeyMessage() }}</div> }
        </div>

        @if (!passkeysLoaded()) {
          <p class="muted" role="status">Loading passkeys…</p>
        } @else if (passkeys().length) {
          <ul class="pk-list" aria-label="Passkeys">
            @for (pk of passkeys(); track pk.id) {
              <li class="pk-row">
                <span class="pk-icon" aria-hidden="true">🔑</span>
                <span class="pk-meta">
                  <strong>{{ pk.name || 'Passkey' }}</strong>
                  <small>Added {{ pk.createdAt | date:'mediumDate' }}@if (pk.lastUsedAt) { · last used {{ pk.lastUsedAt | date:'mediumDate' }} }@if (pk.isBackedUp) { · synced }</small>
                </span>
                @if (removingId() !== pk.id) {
                  <span class="pk-actions">
                    <button class="btn-link" type="button" [attr.aria-expanded]="expandedId() === pk.id" [attr.aria-label]="(expandedId() === pk.id ? 'Hide details for ' : 'Show details for ') + (pk.name || 'passkey')" (click)="toggleDetails(pk)">
                      {{ expandedId() === pk.id ? 'Hide' : 'Details' }}
                    </button>
                    <button class="btn-link danger" type="button" [disabled]="passkeyBusy()" [attr.aria-label]="'Remove ' + (pk.name || 'passkey')" (click)="startRemove(pk)">Remove</button>
                  </span>
                }
                @if (expandedId() === pk.id && removingId() !== pk.id) {
                  <dl class="pk-details">
                    <dt>Type</dt><dd>{{ deviceType(pk) }}</dd>
                    <dt>Device label</dt><dd>{{ pk.name || 'Unnamed device' }}</dd>
                    <dt>Sign-in sync</dt><dd>{{ pk.isBackedUp ? 'Synced across your devices' : 'This device only' }}</dd>
                    <dt>Registered from</dt><dd>{{ pk.createdFromOrigin || 'Unknown origin' }}</dd>
                    <dt>Device/browser</dt><dd>{{ pk.createdFromDevice || 'Unknown device' }}</dd>
                    <dt>Transports</dt><dd>{{ pk.transports.length ? pk.transports.join(', ') : '—' }}</dd>
                    <dt>Added</dt><dd>{{ pk.createdAt | date:'medium' }}</dd>
                    <dt>Last used</dt><dd>{{ pk.lastUsedAt ? (pk.lastUsedAt | date:'medium') : 'Never' }}</dd>
                    <dt>Credential</dt><dd class="mono">{{ pk.id.slice(0, 10) }}…</dd>
                  </dl>
                }
                @if (removingId() === pk.id) {
                  <div class="pk-confirm">
                    <label class="sr-only" for="sec-rmpw">Confirm your password to remove {{ pk.name || 'this passkey' }}</label>
                    <input id="sec-rmpw" class="input" type="password" name="rmpw" autocomplete="current-password"
                           placeholder="Confirm your password" [ngModelOptions]="{ standalone: true }"
                           [(ngModel)]="removePassword" [disabled]="passkeyBusy()" (keydown.escape)="cancelRemove()" />
                    <button class="btn-danger btn-sm" type="button" [disabled]="passkeyBusy() || !removePassword" (click)="confirmRemove(pk)">
                      {{ passkeyBusy() ? 'Removing…' : 'Remove' }}
                    </button>
                    <button class="btn-link" type="button" [disabled]="passkeyBusy()" (click)="cancelRemove()">Cancel</button>
                  </div>
                }
              </li>
            }
          </ul>
        } @else {
          <p class="empty-line">No passkeys yet.</p>
        }

        @if (passkeySupported) {
          @if (passkeys().length >= maxPasskeys()) {
            <p class="muted">You’ve reached the limit of {{ maxPasskeys() }} passkeys. Remove one to add another.</p>
          } @else {
            <div class="pk-add">
              <div class="field grow">
                <label class="field-label" for="sec-pkname">Name for this device <span class="opt">(optional)</span></label>
                <input id="sec-pkname" class="input" type="text" name="pkname" maxlength="60" placeholder="e.g. MacBook Touch ID"
                       [(ngModel)]="newPasskeyName" [disabled]="passkeyBusy()" />
              </div>
              <button class="btn-primary" [class.btn-spin]="passkeyBusy()" type="button" [disabled]="passkeyBusy()" (click)="addPasskey()">
                {{ passkeyBusy() ? 'Waiting for device…' : 'Add a passkey' }}
              </button>
            </div>
          }
        } @else {
          <p class="muted">This browser doesn’t support passkeys.</p>
        }
      </section>
    </div>
  `,
  styles: [`
    .page { display: grid; gap: var(--space-4); max-width: 720px; }
    .page-head .subtitle { margin: var(--space-1) 0 0; }
    .overview { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: var(--space-3) 0 0; padding: 0; list-style: none; }
    .card { display: grid; gap: var(--space-3); padding: var(--space-5); }
    .card h2 { font-size: var(--text-lg); }
    .section-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--space-2); }
    .count { color: var(--muted); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
    .intro { margin: calc(var(--space-2) * -1) 0 0; font-size: var(--text-base); }
    .form { display: grid; gap: var(--space-3); max-width: 420px; }
    .req { color: var(--danger); }
    .opt { color: var(--faint); font-weight: 400; }
    .hint { display: block; margin-top: var(--space-1); }
    .field-error { display: block; margin-top: var(--space-1); color: var(--danger); font-size: var(--text-sm); }
    .codes-box { display: grid; gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--success-border); border-radius: var(--radius-md); background: var(--success-soft); }
    .codes-title { margin: 0; color: var(--success); font-weight: 600; }
    .codes { display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: var(--space-2); list-style: none; padding: 0; margin: 0; }
    .codes li { padding: var(--space-2); border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface); color: var(--text); font-family: var(--font-mono); text-align: center; letter-spacing: 0.05em; }
    .code-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .enroll { display: grid; gap: var(--space-3); padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface-2); }
    .enroll p { margin: 0; }
    /* A QR code needs a light quiet zone to scan, whatever the theme. */
    .qr { display: block; width: 200px; height: 200px; padding: var(--space-2); background: #fff; border: 1px solid var(--border); border-radius: var(--radius-sm); }
    .secret code { display: inline-block; max-width: 100%; overflow-x: auto; vertical-align: middle; padding: 0.15rem 0.4rem; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface); color: var(--text); }
    .enroll-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: var(--space-3); }
    .code-input { font-family: var(--font-mono); letter-spacing: 0.2em; }
    .pk-list { list-style: none; padding: 0; margin: 0; border: 1px solid var(--border); border-radius: var(--radius-md); }
    .pk-row { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2) var(--space-3); padding: var(--space-3); border-bottom: 1px solid var(--border); }
    .pk-row:last-child { border-bottom: 0; }
    .pk-icon { font-size: 1.2rem; }
    .pk-meta { display: flex; flex-direction: column; flex: 1; min-width: 10rem; }
    .pk-meta small { color: var(--muted); font-size: var(--text-xs); }
    .pk-actions { display: inline-flex; gap: var(--space-3); }
    .pk-actions .btn-link { padding: var(--space-1); font-size: var(--text-sm); }
    .pk-confirm { flex-basis: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .pk-confirm .input { flex: 1 1 12rem; width: auto; }
    .pk-confirm.add { max-width: 520px; }
    .pk-details { flex-basis: 100%; display: grid; grid-template-columns: auto 1fr; gap: var(--space-1) var(--space-4); margin: 0; padding: var(--space-2) var(--space-3); background: var(--surface-2); border-radius: var(--radius-sm); }
    .pk-details dt { color: var(--muted); font-size: var(--text-xs); }
    .pk-details dd { margin: 0; font-size: var(--text-sm); color: var(--text); overflow-wrap: anywhere; }
    .pk-details dd.mono { font-family: var(--font-mono); }
    .pk-add { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-2); }
    .pk-add .field { min-width: 14rem; }
    .empty-line { margin: 0; padding: var(--space-3); border: 1px dashed var(--border-strong); border-radius: var(--radius-md); color: var(--muted); text-align: center; }
    .danger-zone { display: grid; gap: var(--space-2); margin-top: var(--space-2); padding: var(--space-3); border: 1px solid var(--danger-border); border-radius: var(--radius-md); background: color-mix(in srgb, var(--danger-soft) 55%, transparent); }
    .danger-zone .input { max-width: 420px; }
    @media (max-width: 560px) { .card { padding: var(--space-4); } .pk-add > button { width: 100%; } }
  `]
})
export class SecurityComponent implements OnInit {
  private auth = inject(AuthService);

  readonly enabled = computed(() => !!this.auth.user()?.twoFactorEnabled);

  ngOnInit(): void {
    this.loadTwoFactorDevices();
    this.loadTwoFactorCapabilities();
    this.loadPasskeys();
    this.loadPasskeyCapabilities();
  }

  // Change password
  currentPassword = '';
  newPassword = '';
  confirmPassword = '';
  readonly pwLoading = signal(false);
  readonly pwMessage = signal<string | null>(null);
  readonly pwOk = signal(false);

  // Two-factor
  readonly enroll = signal<StartTwoFactorDeviceEnrollmentResponse | null>(null);
  enrollCode = '';
  enrollDeviceName = '';
  enrollDeviceType = 'Authenticator App';
  disablePassword = '';
  readonly backupCodes = signal<string[] | null>(null);
  readonly copied = signal(false);
  readonly twoFaLoading = signal(false);
  readonly twoFaMessage = signal<string | null>(null);
  readonly twoFaOk = signal(false);
  readonly twoFactorDevices = signal<TwoFactorDevice[]>([]);
  readonly twoFactorLoaded = signal(false);
  readonly twoFactorMaxDevices = signal(5);
  readonly twoFactorEnabledView = signal(false);
  readonly twoFactorRemovingId = signal<string | null>(null);
  readonly twoFactorDetailsId = signal<string | null>(null);
  twoFactorRemovePassword = '';
  /** Only used when 2FA is already enabled; a first-time setup needs no password. */
  enrollPassword = '';

  changePassword(): void {
    if (this.newPassword !== this.confirmPassword || this.newPassword.length < 12) return;
    this.pwLoading.set(true);
    this.pwMessage.set(null);
    this.auth.changePassword(this.currentPassword, this.newPassword).subscribe({
      next: () => {
        this.pwLoading.set(false);
        this.pwOk.set(true);
        this.pwMessage.set('Password updated.');
        this.currentPassword = this.newPassword = this.confirmPassword = '';
      },
      error: (err: HttpErrorResponse) => {
        this.pwLoading.set(false);
        this.pwOk.set(false);
        this.pwMessage.set(this.messageFrom(err, 'Could not change password.'));
      },
    });
  }

  startEnroll(): void {
    // Required once 2FA is on; the server rejects the call without it.
    if (this.twoFaLoading() || (this.twoFactorEnabledView() && !this.enrollPassword)) return;
    this.twoFaLoading.set(true);
    this.twoFaMessage.set(null);
    this.auth.twoFactorDeviceEnrollStart(this.enrollPassword || undefined).subscribe({
      next: data => {
        this.twoFaLoading.set(false);
        this.enroll.set(data);
        this.enrollPassword = '';
        this.enrollCode = '';
        this.enrollDeviceName = '';
        this.enrollDeviceType = 'Authenticator App';
      },
      error: (err: HttpErrorResponse) => { this.twoFaLoading.set(false); this.setTwoFaError(err, 'Could not start enrollment.'); },
    });
  }

  confirmEnroll(): void {
    if (!this.enrollCode || this.twoFaLoading()) return;
    this.twoFaLoading.set(true);
    this.twoFaMessage.set(null);
    this.auth.twoFactorDeviceEnrollConfirm(
      this.enrollCode.trim(),
      this.enrollDeviceName.trim() || null,
      this.enrollDeviceType.trim() || null,
    ).subscribe({
      next: res => {
        this.twoFaLoading.set(false);
        this.enroll.set(null);
        this.enrollCode = '';
        this.enrollDeviceName = '';
        this.enrollDeviceType = 'Authenticator App';
        this.backupCodes.set(res.backupCodes ?? null);
        this.twoFactorEnabledView.set(res.twoFactorEnabled);
        this.loadTwoFactorDevices();
        this.loadTwoFactorCapabilities();
        this.twoFaOk.set(true);
        this.twoFaMessage.set('Authenticator device registered.');
      },
      error: (err: HttpErrorResponse) => { this.twoFaLoading.set(false); this.setTwoFaError(err, 'The code did not match.'); },
    });
  }

  cancelEnroll(): void {
    this.enroll.set(null);
    this.enrollPassword = '';
    this.enrollCode = '';
    this.enrollDeviceName = '';
    this.enrollDeviceType = 'Authenticator App';
  }

  disable(): void {
    if (!this.disablePassword) return;
    this.twoFaLoading.set(true);
    this.twoFaMessage.set(null);
    this.auth.disableTwoFactor(this.disablePassword).subscribe({
      next: () => {
        this.twoFaLoading.set(false);
        this.disablePassword = '';
        this.backupCodes.set(null);
        this.twoFactorEnabledView.set(false);
        this.twoFactorDevices.set([]);
        this.loadTwoFactorCapabilities();
        this.twoFaOk.set(true);
        this.twoFaMessage.set('Two-factor disabled.');
      },
      error: (err: HttpErrorResponse) => { this.twoFaLoading.set(false); this.setTwoFaError(err, 'Could not disable 2FA.'); },
    });
  }

  loadTwoFactorDevices(): void {
    this.auth.twoFactorDeviceList().subscribe({
      next: list => { this.twoFactorDevices.set(list); this.twoFactorLoaded.set(true); },
      error: () => { this.twoFactorDevices.set([]); this.twoFactorLoaded.set(true); },
    });
  }

  loadTwoFactorCapabilities(): void {
    this.auth.twoFactorDeviceCapabilities().subscribe({
      next: caps => {
        this.twoFactorMaxDevices.set(caps.maxDevices > 0 ? caps.maxDevices : 5);
        this.twoFactorEnabledView.set(caps.twoFactorEnabled);
      },
      error: () => { /* keep defaults */ },
    });
  }

  toggleTwoFactorDetails(id: string): void {
    this.twoFactorDetailsId.update(current => (current === id ? null : id));
  }

  startRemoveTwoFactorDevice(id: string): void {
    this.twoFactorRemovingId.set(id);
    this.twoFactorRemovePassword = '';
    this.twoFaMessage.set(null);
  }

  cancelRemoveTwoFactorDevice(): void {
    this.twoFactorRemovingId.set(null);
    this.twoFactorRemovePassword = '';
  }

  removeTwoFactorDevice(id: string): void {
    if (!this.twoFactorRemovePassword) return;
    this.twoFaLoading.set(true);
    this.twoFaMessage.set(null);
    this.auth.twoFactorDeviceRemove(id, this.twoFactorRemovePassword).subscribe({
      next: () => {
        this.twoFaLoading.set(false);
        this.cancelRemoveTwoFactorDevice();
        this.loadTwoFactorDevices();
        this.loadTwoFactorCapabilities();
        this.twoFaOk.set(true);
        this.twoFaMessage.set('Authenticator device removed.');
      },
      error: (err: HttpErrorResponse) => {
        this.twoFaLoading.set(false);
        this.setTwoFaError(err, 'Could not remove authenticator device.');
      },
    });
  }

  /** Copy the one-time backup codes to the clipboard, newline-separated. */
  copyCodes(codes: string[]): void {
    navigator.clipboard?.writeText(codes.join('\n')).then(
      () => { this.copied.set(true); setTimeout(() => this.copied.set(false), 2000); },
      () => { this.copied.set(false); },
    );
  }

  /** Download the backup codes as a plain-text file the user keeps offline. */
  downloadCodes(codes: string[]): void {
    const account = this.auth.user()?.email ?? this.auth.user()?.username ?? 'your account';
    const body = `Two-factor backup codes for ${account}\n`
      + `Each code can be used once if you lose access to your authenticator app.\n\n`
      + codes.join('\n') + '\n';
    const url = URL.createObjectURL(new Blob([body], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'keshavsingh-2fa-backup-codes.txt';
    link.click();
    URL.revokeObjectURL(url);
  }

  private setTwoFaError(err: HttpErrorResponse, fallback: string): void {
    this.twoFaOk.set(false);
    this.twoFaMessage.set(this.messageFrom(err, fallback));
  }

  // ---- Passkeys ----

  readonly passkeySupported = isPasskeySupported();
  readonly maxPasskeys = signal(5);
  readonly passkeys = signal<PasskeyListItem[]>([]);
  readonly passkeysLoaded = signal(false);
  readonly passkeyBusy = signal(false);
  readonly passkeyMessage = signal<string | null>(null);
  readonly passkeyOk = signal(false);
  newPasskeyName = '';
  /** Id of the passkey currently awaiting a step-up password confirmation, if any. */
  readonly removingId = signal<string | null>(null);
  removePassword = '';
  /** Id of the passkey whose details are expanded, if any. */
  readonly expandedId = signal<string | null>(null);

  toggleDetails(pk: PasskeyListItem): void {
    this.expandedId.update(id => (id === pk.id ? null : pk.id));
  }

  /** A friendly device label derived from the credential's transports. */
  deviceType(pk: PasskeyListItem): string {
    const t = pk.transports ?? [];
    if (t.includes('internal')) return 'This device (fingerprint / face / PIN)';
    if (t.includes('hybrid')) return 'Phone or tablet';
    if (t.includes('usb') || t.includes('nfc') || t.includes('ble')) return 'Security key';
    return 'Passkey';
  }

  loadPasskeys(): void {
    this.auth.passkeyList().subscribe({
      next: list => { this.passkeys.set(list); this.passkeysLoaded.set(true); },
      error: () => this.passkeysLoaded.set(true),
    });
  }

  loadPasskeyCapabilities(): void {
    this.auth.passkeyCapabilities().subscribe({
      next: caps => this.maxPasskeys.set(caps.maxDevices > 0 ? caps.maxDevices : 5),
      error: () => { /* keep default */ },
    });
  }

  /** Registers a new passkey on this device via a WebAuthn create() ceremony. */
  async addPasskey(): Promise<void> {
    this.passkeyBusy.set(true);
    this.passkeyMessage.set(null);
    try {
      const begin = await firstValueFrom(this.auth.passkeyRegisterBegin());
      const attestation = await createPasskey(begin.options as unknown as ServerCredentialOptions);
      const created = await firstValueFrom(
        this.auth.passkeyRegisterComplete(begin.handle, this.newPasskeyName.trim() || null, attestation));
      this.passkeys.update(list => [created, ...list]);
      this.loadPasskeyCapabilities();
      this.newPasskeyName = '';
      this.passkeyOk.set(true);
      this.passkeyMessage.set('Passkey added.');
    } catch (err) {
      this.passkeyOk.set(false);
      this.passkeyMessage.set(err instanceof HttpErrorResponse
        ? this.messageFrom(err, 'Could not add the passkey.')
        : createPasskeyErrorMessage(err, 'Could not add the passkey.'));
    } finally {
      this.passkeyBusy.set(false);
    }
  }

  /** Reveals the step-up password prompt for one passkey. */
  startRemove(pk: PasskeyListItem): void {
    this.removingId.set(pk.id);
    this.removePassword = '';
    this.passkeyMessage.set(null);
  }

  cancelRemove(): void {
    this.removingId.set(null);
    this.removePassword = '';
  }

  /** Removes a passkey after re-confirming the account password (step-up re-authentication). */
  confirmRemove(pk: PasskeyListItem): void {
    if (!this.removePassword) return;
    this.passkeyBusy.set(true);
    this.passkeyMessage.set(null);
    this.auth.passkeyRemove(pk.id, this.removePassword).subscribe({
      next: () => {
        this.passkeyBusy.set(false);
        this.passkeys.update(list => list.filter(p => p.id !== pk.id));
        this.loadPasskeyCapabilities();
        this.cancelRemove();
        this.passkeyOk.set(true);
        this.passkeyMessage.set('Passkey removed.');
      },
      error: (err: HttpErrorResponse) => {
        this.passkeyBusy.set(false);
        this.passkeyOk.set(false);
        this.passkeyMessage.set(this.messageFrom(err, 'Could not remove the passkey.'));
      },
    });
  }

  private messageFrom(err: HttpErrorResponse, fallback: string): string {
    return typeof err.error?.error === 'string' ? err.error.error : fallback;
  }
}
