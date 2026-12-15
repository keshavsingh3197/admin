import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { I18nService } from '../../core/services/i18n.service';
import {
  ConfirmTwoFactorDeviceEnrollmentResponse,
  PasskeyListItem,
  StartTwoFactorDeviceEnrollmentResponse,
  TwoFactorDevice,
} from '../../core/models/auth.models';
import { createPasskey, passkeyErrorKey, isPasskeySupported, ServerCredentialOptions } from '../../core/services/webauthn';

/**
 * Self-service account security for the signed-in identity: change password and manage the
 * authenticator (TOTP) second factor. Backed by the shared bearer surface (/api/auth/*), which
 * the admin backend already exposes — no new endpoints needed.
 */
@Component({
  selector: 'app-security',
  imports: [FormsModule],
  template: `
    <div class="page">
      <header class="page-head">
        <h1 class="page-title">{{ t('admin.security.title') }}</h1>
        <p class="subtitle">{{ t('admin.security.subtitle') }}</p>
        <ul class="overview" [attr.aria-label]="t('admin.security.overview')">
          <li><span class="status" [class.ok]="twoFactorEnabledView()" [class.warn]="!twoFactorEnabledView()">{{ twoFactorEnabledView() ? t('admin.security.twoFactorOn') : t('admin.security.twoFactorOff') }}</span></li>
          <li><span class="status neutral">{{ t(twoFactorDevices().length === 1 ? 'admin.security.authenticatorCount.one' : 'admin.security.authenticatorCount.other', { n: twoFactorDevices().length }) }}</span></li>
          <li><span class="status neutral">{{ t(passkeys().length === 1 ? 'admin.security.passkeyCount.one' : 'admin.security.passkeyCount.other', { n: passkeys().length }) }}</span></li>
        </ul>
      </header>

      <!-- Change password -->
      <section class="card" aria-labelledby="sec-pw-title">
        <h2 id="sec-pw-title">{{ t('admin.security.changePassword') }}</h2>
        <div aria-live="polite">
          @if (pwMessage()) { <div class="banner" [class.ok]="pwOk()">{{ pwMessage() }}</div> }
        </div>
        <form class="form" (ngSubmit)="changePassword()" novalidate>
          <div class="field">
            <label class="field-label" for="sec-cur">{{ t('admin.security.currentPassword') }} <span class="req" aria-hidden="true">*</span></label>
            <input id="sec-cur" class="input" type="password" name="cur" autocomplete="current-password"
                   [(ngModel)]="currentPassword" [disabled]="pwLoading()" required />
          </div>
          <div class="field">
            <label class="field-label" for="sec-new">{{ t('admin.security.newPassword') }} <span class="req" aria-hidden="true">*</span></label>
            <input id="sec-new" class="input" type="password" name="new" autocomplete="new-password"
                   [(ngModel)]="newPassword" #newCtl="ngModel" [disabled]="pwLoading()" required
                   [attr.aria-invalid]="newCtl.touched && newPassword.length < 12" aria-describedby="sec-new-hint" />
            <span id="sec-new-hint" class="hint" [class.field-error]="newCtl.touched && newPassword.length < 12">{{ t('admin.security.passwordLengthHint', { min: 12, len: newPassword.length }) }}</span>
          </div>
          <div class="field">
            <label class="field-label" for="sec-conf">{{ t('admin.security.confirmNewPassword') }} <span class="req" aria-hidden="true">*</span></label>
            <input id="sec-conf" class="input" type="password" name="conf" autocomplete="new-password"
                   [(ngModel)]="confirmPassword" #confCtl="ngModel" [disabled]="pwLoading()" required
                   [attr.aria-invalid]="confCtl.touched && confirmPassword !== newPassword" aria-describedby="sec-conf-err" />
            @if (confCtl.touched && confirmPassword && confirmPassword !== newPassword) { <span id="sec-conf-err" class="field-error">{{ t('admin.security.passwordMismatch') }}</span> }
          </div>
          <div>
            <button class="btn-primary" [class.btn-spin]="pwLoading()" type="submit"
                    [disabled]="pwLoading() || !currentPassword || newPassword.length < 12 || newPassword !== confirmPassword">
              {{ pwLoading() ? t('common.state.saving') : t('admin.security.updatePassword') }}
            </button>
          </div>
        </form>
      </section>

      <!-- Two-factor -->
      <section class="card" aria-labelledby="sec-2fa-title">
        <div class="section-head">
          <h2 id="sec-2fa-title">{{ t('admin.security.twoFactorTitle') }}</h2>
          <span class="count">{{ t('admin.security.deviceCount', { n: twoFactorDevices().length, max: twoFactorMaxDevices() }) }}</span>
        </div>
        <p class="muted intro">{{ t('admin.security.twoFactorIntro') }}</p>
        <div aria-live="polite">
          @if (twoFaMessage()) { <div class="banner" [class.ok]="twoFaOk()">{{ twoFaMessage() }}</div> }
        </div>

        @if (backupCodes(); as codes) {
          <div class="codes-box" role="region" aria-labelledby="sec-codes-title">
            <p id="sec-codes-title" class="codes-title">{{ t('admin.security.backupCodesTitle') }}</p>
            <ul class="codes">@for (c of codes; track c) { <li>{{ c }}</li> }</ul>
            <div class="code-actions">
              <button class="btn-secondary" type="button" (click)="copyCodes(codes)">
                {{ copied() ? '✓ ' + t('admin.security.copied') : t('admin.security.copyCodes') }}
              </button>
              <button class="btn-secondary" type="button" (click)="downloadCodes(codes)">{{ t('admin.security.downloadTxt') }}</button>
              <span class="sr-only" aria-live="polite">{{ copied() ? t('admin.security.codesCopiedAria') : '' }}</span>
            </div>
            <p class="hint">{{ t('admin.security.backupCodesHint') }}</p>
          </div>
        }

        @if (!twoFactorLoaded()) {
          <p class="muted" role="status">{{ t('admin.security.loadingDevices') }}</p>
        } @else if (twoFactorDevices().length > 0) {
          <ul class="pk-list" [attr.aria-label]="t('admin.security.devicesAria')">
            @for (d of twoFactorDevices(); track d.id) {
              <li class="pk-row">
                <span class="pk-icon" aria-hidden="true">📱</span>
                <span class="pk-meta">
                  <strong>{{ d.name }}</strong>
                  <small>{{ d.deviceType }} · {{ t('admin.security.addedOn', { date: fmtDay(d.createdAt) }) }}@if (d.lastUsedAt) { · {{ t('admin.security.lastUsedOn', { date: fmtDay(d.lastUsedAt) }) }} }</small>
                </span>

                @if (twoFactorRemovingId() !== d.id) {
                  <span class="pk-actions">
                    <button class="btn-link" type="button" [attr.aria-expanded]="twoFactorDetailsId() === d.id" [attr.aria-label]="t(twoFactorDetailsId() === d.id ? 'admin.security.hideDetailsFor' : 'admin.security.showDetailsFor', { name: d.name })" (click)="toggleTwoFactorDetails(d.id)">
                      {{ twoFactorDetailsId() === d.id ? t('common.actions.hide') : t('common.actions.details') }}
                    </button>
                    <button class="btn-link danger" type="button" [disabled]="twoFaLoading()" [attr.aria-label]="t('admin.security.removeNamed', { name: d.name })" (click)="startRemoveTwoFactorDevice(d.id)">{{ t('common.actions.remove') }}</button>
                  </span>
                }

                @if (twoFactorDetailsId() === d.id && twoFactorRemovingId() !== d.id) {
                  <dl class="pk-details">
                    <dt>{{ t('admin.security.detail.type') }}</dt><dd>{{ d.deviceType }}</dd>
                    <dt>{{ t('admin.security.detail.registeredFrom') }}</dt><dd>{{ d.createdFromOrigin || t('admin.security.unknownOrigin') }}</dd>
                    <dt>{{ t('admin.security.detail.deviceBrowser') }}</dt><dd>{{ d.createdFromDevice || t('admin.sessions.unknownDevice') }}</dd>
                    <dt>{{ t('admin.security.detail.added') }}</dt><dd>{{ fmtDateTime(d.createdAt) }}</dd>
                    <dt>{{ t('admin.security.detail.lastUsed') }}</dt><dd>{{ d.lastUsedAt ? fmtDateTime(d.lastUsedAt) : t('common.label.never') }}</dd>
                  </dl>
                }

                @if (twoFactorRemovingId() === d.id) {
                  <div class="pk-confirm">
                    <label class="sr-only" for="sec-rm2fa">{{ t('admin.security.confirmToRemove', { name: d.name }) }}</label>
                    <input id="sec-rm2fa" class="input" type="password" name="rm2fa" autocomplete="current-password"
                           [placeholder]="t('admin.security.confirmPassword')" [ngModelOptions]="{ standalone: true }"
                           [(ngModel)]="twoFactorRemovePassword" [disabled]="twoFaLoading()" (keydown.escape)="cancelRemoveTwoFactorDevice()" />
                    <button class="btn-danger btn-sm" type="button" [disabled]="twoFaLoading() || !twoFactorRemovePassword" (click)="removeTwoFactorDevice(d.id)">
                      {{ twoFaLoading() ? t('admin.sessions.removing') : t('common.actions.remove') }}
                    </button>
                    <button class="btn-link" type="button" [disabled]="twoFaLoading()" (click)="cancelRemoveTwoFactorDevice()">{{ t('common.actions.cancel') }}</button>
                  </div>
                }
              </li>
            }
          </ul>
        }

        @if (enroll(); as data) {
          <div class="enroll">
            <p>{{ t('admin.security.scanQr') }}</p>
            <img class="qr" [src]="data.qrCodePngDataUrl" [alt]="t('admin.security.qrAlt')" width="200" height="200" loading="lazy" decoding="async" />
            <p class="secret">{{ t('admin.security.manualKey') }} <code>{{ data.secret }}</code></p>
            <div class="enroll-grid">
              <div class="field">
                <label class="field-label" for="sec-dname">{{ t('admin.security.deviceName') }}</label>
                <input id="sec-dname" class="input" type="text" name="dname" maxlength="80" [placeholder]="t('admin.security.deviceNamePlaceholder')"
                       [(ngModel)]="enrollDeviceName" [disabled]="twoFaLoading()" />
              </div>
              <div class="field">
                <label class="field-label" for="sec-dtype">{{ t('admin.security.deviceType') }}</label>
                <input id="sec-dtype" class="input" type="text" name="dtype" maxlength="60" [placeholder]="t('admin.security.authenticatorApp')"
                       [(ngModel)]="enrollDeviceType" [disabled]="twoFaLoading()" />
              </div>
              <div class="field">
                <label class="field-label" for="sec-code">{{ t('admin.security.sixDigitCode') }} <span class="req" aria-hidden="true">*</span></label>
                <input id="sec-code" class="input code-input" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="8"
                       [(ngModel)]="enrollCode" [disabled]="twoFaLoading()" (keydown.enter)="confirmEnroll()" />
              </div>
            </div>
            <div class="code-actions">
              <button class="btn-primary" [class.btn-spin]="twoFaLoading()" type="button" [disabled]="twoFaLoading() || !enrollCode" (click)="confirmEnroll()">
                {{ twoFaLoading() ? t('admin.security.confirming') : (data.alreadyEnabled ? t('admin.security.registerDevice') : t('admin.security.confirmEnable')) }}
              </button>
              <button class="btn-secondary" type="button" [disabled]="twoFaLoading()" (click)="cancelEnroll()">{{ t('common.actions.cancel') }}</button>
            </div>
          </div>
        } @else {
          @if (twoFactorDevices().length >= twoFactorMaxDevices()) {
            <p class="muted">{{ t('admin.security.deviceLimit', { max: twoFactorMaxDevices() }) }}</p>
          } @else if (twoFactorEnabledView()) {
            <!-- Adding a device to an account that already has 2FA reveals the account's existing
                 authenticator key, so it costs the password — the same bar as removing one. -->
            <div class="pk-confirm add">
              <label class="sr-only" for="sec-add2fa">{{ t('admin.security.confirmToAdd') }}</label>
              <input id="sec-add2fa" class="input" type="password" name="add2fa" autocomplete="current-password"
                     [placeholder]="t('admin.security.confirmPassword')" [ngModelOptions]="{ standalone: true }"
                     [(ngModel)]="enrollPassword" [disabled]="twoFaLoading()" (keydown.enter)="startEnroll()" />
              <button class="btn-primary" [class.btn-spin]="twoFaLoading()" type="button" [disabled]="twoFaLoading() || !enrollPassword" (click)="startEnroll()">
                {{ twoFaLoading() ? t('admin.security.starting') : t('admin.security.addDevice') }}
              </button>
            </div>
          } @else {
            <button class="btn-primary" [class.btn-spin]="twoFaLoading()" type="button" [disabled]="twoFaLoading()" (click)="startEnroll()">
              {{ twoFaLoading() ? t('admin.security.starting') : t('admin.security.setUp') }}
            </button>
          }
        }

        @if (twoFactorEnabledView()) {
          <div class="danger-zone">
            <div class="field">
              <label class="field-label" for="sec-dpw">{{ t('admin.security.disableAll') }}</label>
              <input id="sec-dpw" class="input" type="password" name="dpw" autocomplete="current-password" [placeholder]="t('admin.security.confirmPassword')"
                     [(ngModel)]="disablePassword" [disabled]="twoFaLoading()" aria-describedby="sec-dpw-hint" />
              <span id="sec-dpw-hint" class="hint">{{ t('admin.security.disableHint') }}</span>
            </div>
            <div>
              <button class="btn-danger" type="button" [disabled]="twoFaLoading() || !disablePassword" (click)="disable()">
                {{ twoFaLoading() ? t('admin.security.disabling') : t('admin.security.disable') }}
              </button>
            </div>
          </div>
        }
      </section>

      <!-- Passkeys -->
      <section class="card" aria-labelledby="sec-pk-title">
        <div class="section-head">
          <h2 id="sec-pk-title">{{ t('admin.security.passkeys') }}</h2>
          <span class="count">{{ t('admin.security.deviceCount', { n: passkeys().length, max: maxPasskeys() }) }}</span>
        </div>
        <p class="muted intro">{{ t('admin.security.passkeyIntro') }}</p>

        <div aria-live="polite">
          @if (passkeyMessage()) { <div class="banner" [class.ok]="passkeyOk()">{{ passkeyMessage() }}</div> }
        </div>

        @if (!passkeysLoaded()) {
          <p class="muted" role="status">{{ t('admin.security.loadingPasskeys') }}</p>
        } @else if (passkeys().length) {
          <ul class="pk-list" [attr.aria-label]="t('admin.security.passkeys')">
            @for (pk of passkeys(); track pk.id) {
              <li class="pk-row">
                <span class="pk-icon" aria-hidden="true">🔑</span>
                <span class="pk-meta">
                  <strong>{{ pk.name || t('admin.security.passkey') }}</strong>
                  <small>{{ t('admin.security.addedOn', { date: fmtDay(pk.createdAt) }) }}@if (pk.lastUsedAt) { · {{ t('admin.security.lastUsedOn', { date: fmtDay(pk.lastUsedAt) }) }} }@if (pk.isBackedUp) { · {{ t('admin.security.synced') }} }</small>
                </span>
                @if (removingId() !== pk.id) {
                  <span class="pk-actions">
                    <button class="btn-link" type="button" [attr.aria-expanded]="expandedId() === pk.id" [attr.aria-label]="t(expandedId() === pk.id ? 'admin.security.hideDetailsFor' : 'admin.security.showDetailsFor', { name: pk.name || t('admin.security.passkey') })" (click)="toggleDetails(pk)">
                      {{ expandedId() === pk.id ? t('common.actions.hide') : t('common.actions.details') }}
                    </button>
                    <button class="btn-link danger" type="button" [disabled]="passkeyBusy()" [attr.aria-label]="t('admin.security.removeNamed', { name: pk.name || t('admin.security.passkey') })" (click)="startRemove(pk)">{{ t('common.actions.remove') }}</button>
                  </span>
                }
                @if (expandedId() === pk.id && removingId() !== pk.id) {
                  <dl class="pk-details">
                    <dt>{{ t('admin.security.detail.type') }}</dt><dd>{{ deviceType(pk) }}</dd>
                    <dt>{{ t('admin.security.detail.deviceLabel') }}</dt><dd>{{ pk.name || t('admin.security.unnamedDevice') }}</dd>
                    <dt>{{ t('admin.security.detail.sync') }}</dt><dd>{{ pk.isBackedUp ? t('admin.security.syncedAcross') : t('admin.security.thisDeviceOnly') }}</dd>
                    <dt>{{ t('admin.security.detail.registeredFrom') }}</dt><dd>{{ pk.createdFromOrigin || t('admin.security.unknownOrigin') }}</dd>
                    <dt>{{ t('admin.security.detail.deviceBrowser') }}</dt><dd>{{ pk.createdFromDevice || t('admin.sessions.unknownDevice') }}</dd>
                    <dt>{{ t('admin.security.detail.transports') }}</dt><dd>{{ pk.transports.length ? pk.transports.join(', ') : '—' }}</dd>
                    <dt>{{ t('admin.security.detail.added') }}</dt><dd>{{ fmtDateTime(pk.createdAt) }}</dd>
                    <dt>{{ t('admin.security.detail.lastUsed') }}</dt><dd>{{ pk.lastUsedAt ? fmtDateTime(pk.lastUsedAt) : t('common.label.never') }}</dd>
                    <dt>{{ t('admin.security.detail.credential') }}</dt><dd class="mono">{{ pk.id.slice(0, 10) }}…</dd>
                  </dl>
                }
                @if (removingId() === pk.id) {
                  <div class="pk-confirm">
                    <label class="sr-only" for="sec-rmpw">{{ t('admin.security.confirmToRemove', { name: pk.name || t('admin.security.thisPasskey') }) }}</label>
                    <input id="sec-rmpw" class="input" type="password" name="rmpw" autocomplete="current-password"
                           [placeholder]="t('admin.security.confirmPassword')" [ngModelOptions]="{ standalone: true }"
                           [(ngModel)]="removePassword" [disabled]="passkeyBusy()" (keydown.escape)="cancelRemove()" />
                    <button class="btn-danger btn-sm" type="button" [disabled]="passkeyBusy() || !removePassword" (click)="confirmRemove(pk)">
                      {{ passkeyBusy() ? t('admin.sessions.removing') : t('common.actions.remove') }}
                    </button>
                    <button class="btn-link" type="button" [disabled]="passkeyBusy()" (click)="cancelRemove()">{{ t('common.actions.cancel') }}</button>
                  </div>
                }
              </li>
            }
          </ul>
        } @else {
          <p class="empty-line">{{ t('admin.security.noPasskeys') }}</p>
        }

        @if (passkeySupported) {
          @if (passkeys().length >= maxPasskeys()) {
            <p class="muted">{{ t('admin.security.passkeyLimit', { max: maxPasskeys() }) }}</p>
          } @else {
            <div class="pk-add">
              <div class="field grow">
                <label class="field-label" for="sec-pkname">{{ t('admin.security.passkeyName') }} <span class="opt">({{ t('common.label.optional') }})</span></label>
                <input id="sec-pkname" class="input" type="text" name="pkname" maxlength="60" [placeholder]="t('admin.security.passkeyNamePlaceholder')"
                       [(ngModel)]="newPasskeyName" [disabled]="passkeyBusy()" />
              </div>
              <!-- A passkey is a lasting way in, so adding one costs the password — the same bar as
                   removing one or adding an authenticator. -->
              <div class="field grow">
                <label class="field-label" for="sec-addpkpw">{{ t('admin.security.confirmPassword') }} <span class="req" aria-hidden="true">*</span></label>
                <input id="sec-addpkpw" class="input" type="password" name="addpkpw" autocomplete="current-password"
                       [(ngModel)]="addPasskeyPassword" [disabled]="passkeyBusy()" required (keydown.enter)="addPasskey()" />
              </div>
              <button class="btn-primary" [class.btn-spin]="passkeyBusy()" type="button" [disabled]="passkeyBusy() || !addPasskeyPassword" (click)="addPasskey()">
                {{ passkeyBusy() ? t('admin.security.waitingForDevice') : t('admin.security.addPasskey') }}
              </button>
            </div>
          }
        } @else {
          <p class="muted">{{ t('admin.security.passkeyUnsupported') }}</p>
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
  readonly i18n = inject(I18nService);

  t(key: string, params?: Record<string, string | number>): string { return this.i18n.t(key, params); }

  private intlLocale(): string { return this.i18n.locale() === 'hi' ? 'hi-IN' : 'en-IN'; }

  /** A calendar day in the active language. */
  fmtDay(value: string | null | undefined): string { return this.format(value, { dateStyle: 'medium' }); }

  /** Date and time in the active language. */
  fmtDateTime(value: string | null | undefined): string { return this.format(value, { dateStyle: 'medium', timeStyle: 'medium' }); }

  private format(value: string | null | undefined, options: Intl.DateTimeFormatOptions): string {
    if (!value) return '';
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(this.intlLocale(), options).format(d);
  }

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
  enrollDeviceType = this.t('admin.security.authenticatorApp');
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
        this.pwMessage.set(this.t('admin.security.passwordUpdated'));
        this.currentPassword = this.newPassword = this.confirmPassword = '';
      },
      error: (err: HttpErrorResponse) => {
        this.pwLoading.set(false);
        this.pwOk.set(false);
        this.pwMessage.set(this.messageFrom(err, this.t('admin.security.passwordFailed')));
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
        this.enrollDeviceType = this.t('admin.security.authenticatorApp');
      },
      error: (err: HttpErrorResponse) => { this.twoFaLoading.set(false); this.setTwoFaError(err, this.t('admin.security.enrollStartFailed')); },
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
        this.enrollDeviceType = this.t('admin.security.authenticatorApp');
        this.backupCodes.set(res.backupCodes ?? null);
        this.twoFactorEnabledView.set(res.twoFactorEnabled);
        this.loadTwoFactorDevices();
        this.loadTwoFactorCapabilities();
        this.twoFaOk.set(true);
        this.twoFaMessage.set(this.t('admin.security.deviceRegistered'));
      },
      error: (err: HttpErrorResponse) => { this.twoFaLoading.set(false); this.setTwoFaError(err, this.t('admin.security.codeMismatch')); },
    });
  }

  cancelEnroll(): void {
    this.enroll.set(null);
    this.enrollPassword = '';
    this.enrollCode = '';
    this.enrollDeviceName = '';
    this.enrollDeviceType = this.t('admin.security.authenticatorApp');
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
        this.twoFaMessage.set(this.t('admin.security.twoFactorDisabled'));
      },
      error: (err: HttpErrorResponse) => { this.twoFaLoading.set(false); this.setTwoFaError(err, this.t('admin.security.disableFailed')); },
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
        this.twoFaMessage.set(this.t('admin.security.deviceRemoved'));
      },
      error: (err: HttpErrorResponse) => {
        this.twoFaLoading.set(false);
        this.setTwoFaError(err, this.t('admin.security.deviceRemoveFailed'));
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
    const account = this.auth.user()?.email ?? this.auth.user()?.username ?? this.t('admin.security.yourAccount');
    const body = this.t('admin.security.codesFileHeading', { account }) + '\n'
      + this.t('admin.security.codesFileNote') + '\n\n'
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
  /** Step-up password for adding a passkey; cleared after every attempt. */
  addPasskeyPassword = '';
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
    if (t.includes('internal')) return this.t('admin.security.type.internal');
    if (t.includes('hybrid')) return this.t('admin.security.type.hybrid');
    if (t.includes('usb') || t.includes('nfc') || t.includes('ble')) return this.t('admin.security.type.securityKey');
    return this.t('admin.security.passkey');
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
    if (!this.addPasskeyPassword) return;
    const password = this.addPasskeyPassword;
    // Do not keep the password around longer than the begin call needs it.
    this.addPasskeyPassword = '';
    this.passkeyBusy.set(true);
    this.passkeyMessage.set(null);
    try {
      const begin = await firstValueFrom(this.auth.passkeyRegisterBegin(password));
      const attestation = await createPasskey(begin.options as unknown as ServerCredentialOptions);
      const created = await firstValueFrom(
        this.auth.passkeyRegisterComplete(begin.handle, this.newPasskeyName.trim() || null, attestation));
      this.passkeys.update(list => [created, ...list]);
      this.loadPasskeyCapabilities();
      this.newPasskeyName = '';
      this.passkeyOk.set(true);
      this.passkeyMessage.set(this.t('admin.security.passkeyAdded'));
    } catch (err) {
      this.passkeyOk.set(false);
      this.passkeyMessage.set(err instanceof HttpErrorResponse
        ? this.messageFrom(err, this.t('admin.security.passkeyAddFailed'))
        : this.passkeyError(err));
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
        this.passkeyMessage.set(this.t('admin.security.passkeyRemoved'));
      },
      error: (err: HttpErrorResponse) => {
        this.passkeyBusy.set(false);
        this.passkeyOk.set(false);
        this.passkeyMessage.set(this.messageFrom(err, this.t('admin.security.passkeyRemoveFailed')));
      },
    });
  }

  /** The browser's WebAuthn failures, in the active language; never the browser's own (English) text. */
  private passkeyError(err: unknown): string {
    if (err instanceof DOMException) {
      if (err.name === 'NotAllowedError' || err.name === 'AbortError') return this.t('admin.security.passkeyDismissed');
      if (err.name === 'InvalidStateError') return this.t('admin.security.passkeyExists');
      if (err.name === 'SecurityError') return this.t('admin.security.passkeyOriginBlocked');
    }
    return this.t(passkeyErrorKey(err, 'admin.security.passkeyAddFailed'));
  }

  private messageFrom(err: HttpErrorResponse, fallback: string): string {
    return typeof err.error?.error === 'string' ? err.error.error : fallback;
  }
}
