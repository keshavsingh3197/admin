import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, forkJoin } from 'rxjs';
import { SettingsService } from '../../core/services/settings.service';
import { ConfigService } from '../../core/services/config.service';
import { I18nService } from '../../core/services/i18n.service';
import { PackageInventoryService } from '../../core/services/package-inventory.service';
import { environment } from '../../../environments/environment';
import { SettingsView, UpsertWebsiteLinkRequest, WebsiteLinkView } from '../../core/models/settings.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';
import { UiMessage, formatDateTime, msgFromError, msgKey } from '../localization/locale-format';

type SettingsTab = 'general' | 'storage' | 'integrations';

/** One bounded number input: the model field, the form-control name, its label key and its range. */
interface NumberField {
  key: keyof SettingsView;
  name: string;
  label: string;
  min: number;
  max: number;
}

/** Session-lifetime and retention inputs on the General tab. */
const SESSION_FIELDS: ReadonlyArray<NumberField> = [
  { key: 'accessTokenMinutes', name: 'atm', label: 'admin.settings.field.accessTokenMinutes', min: 1, max: 240 },
  { key: 'refreshTokenDays', name: 'rtd', label: 'admin.settings.field.refreshTokenDays', min: 1, max: 90 },
  { key: 'twoFactorTokenMinutes', name: 'tft', label: 'admin.settings.field.twoFactorTokenMinutes', min: 1, max: 30 },
  { key: 'refreshTokenRetentionDays', name: 'rtr', label: 'admin.settings.field.refreshTokenRetentionDays', min: 1, max: 365 },
  { key: 'analyticsRetentionDays', name: 'ar', label: 'admin.settings.field.analyticsRetentionDays', min: 1, max: 3650 },
  { key: 'loginAuditRetentionDays', name: 'lar', label: 'admin.settings.field.loginAuditRetentionDays', min: 1, max: 3650 },
  { key: 'adminAuditRetentionDays', name: 'aar', label: 'admin.settings.field.adminAuditRetentionDays', min: 1, max: 3650 },
];

/** Lockout and second-factor inputs on the General tab. */
const SECURITY_FIELDS: ReadonlyArray<NumberField> = [
  { key: 'maxFailedLoginAttempts', name: 'mfa', label: 'admin.settings.field.maxFailedLoginAttempts', min: 1, max: 20 },
  { key: 'lockoutMinutes', name: 'lm', label: 'admin.settings.field.lockoutMinutes', min: 1, max: 1440 },
  { key: 'emailOtpMinutes', name: 'eo', label: 'admin.settings.field.emailOtpMinutes', min: 1, max: 60 },
  { key: 'backupCodeCount', name: 'bc', label: 'admin.settings.field.backupCodeCount', min: 5, max: 20 },
];

/** Every bounded numeric field — the same bounds the inputs advertise. */
const NUMBER_FIELDS: ReadonlyArray<NumberField> = [...SESSION_FIELDS, ...SECURITY_FIELDS];

interface SettingsImportPayload {
  settings?: Partial<SettingsView>;
  websites?: Array<Partial<WebsiteLinkView>>;
}

/**
 * Runtime auth-security settings for the identity provider (Admin only). Changes are stored in the
 * database and read live by the shared auth engine — no redeploy needed.
 */
@Component({
  selector: 'app-settings',
  imports: [FormsModule, RouterLink, LoadingStateComponent],
  template: `
    <div class="set-wrap">
      <header class="head">
        <div class="head-copy">
          <h1 class="page-title">{{ i18n.t('admin.nav.settings') }}</h1>
          <p class="subtitle">{{ i18n.t('admin.settings.subtitle') }}</p>
        </div>
        <div class="head-actions">
          <button class="icon-btn tooltip" type="button" [attr.data-tip]="i18n.t('admin.settings.reload')"
            [attr.aria-label]="i18n.t('admin.settings.reload')" [disabled]="loading() || busy()" (click)="reload()"><span aria-hidden="true" [class.spin]="loading()">↻</span></button>
          <button class="icon-btn tooltip" type="button" [attr.data-tip]="i18n.t('admin.settings.exportTip')"
            [attr.aria-label]="i18n.t('admin.settings.exportAria')" [disabled]="loading() || busy() || !model()" (click)="exportConfig()"><span aria-hidden="true">⤓</span></button>
          <button class="icon-btn tooltip" type="button" [attr.data-tip]="i18n.t('admin.settings.importTip')"
            [attr.aria-label]="i18n.t('admin.settings.importAria')" [disabled]="loading() || busy() || !model()" (click)="importInput.click()"><span aria-hidden="true">⤒</span></button>
          <input #importInput type="file" accept="application/json" class="hidden-input" tabindex="-1" aria-hidden="true" (change)="importConfig($event)" />
        </div>
      </header>
      @if (message(); as msg) {
        <div class="banner" [class.ok]="ok()" [attr.role]="ok() ? 'status' : 'alert'">
          <span class="grow">{{ say(msg) }}</span>
          <button type="button" class="icon-btn dismiss" [attr.aria-label]="i18n.t('admin.common.dismissMessage')" (click)="message.set(null)">×</button>
        </div>
      }

      @if (loading()) {
        <app-loading-state mode="list" [count]="5" [title]="i18n.t('admin.settings.loading')" />
      } @else if (model(); as m) {
        <div class="tabs" role="tablist" [attr.aria-label]="i18n.t('admin.settings.sections')" (keydown)="onTabKey($event)">
          @for (t of tabs; track t.id) {
            <button type="button" role="tab" class="tab" [id]="'set-tab-' + t.id" aria-controls="set-panel"
              [class.active]="activeTab() === t.id" [attr.aria-selected]="activeTab() === t.id"
              [attr.tabindex]="activeTab() === t.id ? 0 : -1" (click)="setTab(t.id)">
              {{ i18n.t(t.label) }}
              @if (t.id === 'integrations') {
                <span class="tab-count" [attr.aria-label]="i18n.t('admin.settings.configuredCount', { n: configuredIntegrationCount(m) })">{{ configuredIntegrationCount(m) }}</span>
              }
            </button>
          }
        </div>

        <form class="card" #f="ngForm" (ngSubmit)="save(f)" novalidate id="set-panel" role="tabpanel"
              [attr.aria-labelledby]="'set-tab-' + activeTab()" [attr.aria-busy]="busy()">
          @if (activeTab() === 'general') {
            <h2>{{ i18n.t('admin.settings.general') }}</h2>
            <label class="field"><span>{{ i18n.t('admin.settings.siteTitle') }}</span>
              <input class="input" type="text" name="title" [(ngModel)]="m.siteTitle" /></label>

            <h2>{{ i18n.t('admin.settings.launcherLinks') }}</h2>
            <p class="hint">{{ i18n.t('admin.settings.launcherHint') }}</p>
            <div class="grid">
              <label class="field"><span>{{ i18n.t('admin.settings.blogUrl') }}</span>
                <input class="input" type="url" name="blog" [(ngModel)]="m.blogUrl" /></label>
              <label class="field"><span>{{ i18n.t('admin.settings.blogAdminUrl') }}</span>
                <input class="input" type="url" name="blogadmin" [(ngModel)]="m.blogAdminUrl" /></label>
            </div>

            <h2>{{ i18n.t('admin.settings.applications') }}</h2>
            <p class="hint">{{ i18n.t('admin.settings.applicationsHint.before') }} <a routerLink="/website">{{ i18n.t('admin.nav.websites') }}</a> {{ i18n.t('admin.settings.applicationsHint.after') }}</p>

            <h2>{{ i18n.t('admin.settings.sessionLifetime') }}</h2>
            <p class="hint">{{ i18n.t('admin.settings.sessionHint') }}</p>
            <div class="grid">
              @for (n of sessionFields; track n.key) {
                <label class="field"><span>{{ i18n.t(n.label) }} <small class="faint">({{ n.min }}–{{ n.max }})</small></span>
                  <input class="input" type="number" [min]="n.min" [max]="n.max" step="1" [name]="n.name" [(ngModel)]="$any(m)[n.key]"
                    [attr.aria-invalid]="outOfRange(m[n.key], n.min, n.max)" [attr.aria-describedby]="outOfRange(m[n.key], n.min, n.max) ? 'set-' + n.name + '-err' : null" />
                  @if (outOfRange(m[n.key], n.min, n.max)) { <small [id]="'set-' + n.name + '-err'" class="err">{{ i18n.t('admin.settings.err.range', { min: n.min, max: n.max }) }}</small> }</label>
              }
            </div>
            <p class="hint">{{ i18n.t('admin.settings.auditHint.before') }} <a routerLink="/audit">{{ i18n.t('admin.nav.audit') }}</a>{{ i18n.t('admin.settings.auditHint.after') }}</p>
            <p class="hint">{{ i18n.t('admin.settings.retentionHint.before') }} <a routerLink="/data-retention">{{ i18n.t('admin.nav.dataRetention') }}</a> {{ i18n.t('admin.settings.retentionHint.after') }}</p>
            <label class="chk"><input type="checkbox" name="singleSession" [(ngModel)]="m.enforceSingleSessionPerUser" /> {{ i18n.t('admin.settings.singleSession') }}</label>

            <h2>{{ i18n.t('admin.settings.signInSecurity') }}</h2>
            <div class="grid">
              @for (n of securityFields; track n.key) {
                <label class="field"><span>{{ i18n.t(n.label) }} <small class="faint">({{ n.min }}–{{ n.max }})</small></span>
                  <input class="input" type="number" [min]="n.min" [max]="n.max" step="1" [name]="n.name" [(ngModel)]="$any(m)[n.key]"
                    [attr.aria-invalid]="outOfRange(m[n.key], n.min, n.max)" [attr.aria-describedby]="outOfRange(m[n.key], n.min, n.max) ? 'set-' + n.name + '-err' : null" />
                  @if (outOfRange(m[n.key], n.min, n.max)) { <small [id]="'set-' + n.name + '-err'" class="err">{{ i18n.t('admin.settings.err.range', { min: n.min, max: n.max }) }}</small> }</label>
              }
            </div>

            <h2>{{ i18n.t('admin.settings.twoFactorFallback') }}</h2>
            <p class="hint">{{ i18n.t('admin.settings.twoFactorHint') }}</p>
            <label class="chk"><input type="checkbox" name="e2fa" [(ngModel)]="m.emailTwoFactorEnabled" /> {{ i18n.t('admin.settings.allowEmailFallback') }}</label>
            <label class="chk"><input type="checkbox" name="s2fa" [(ngModel)]="m.smsTwoFactorEnabled" /> {{ i18n.t('admin.settings.allowSmsFallback') }}</label>

            <h2>{{ i18n.t('admin.settings.passkeys') }}</h2>
            <p class="hint">{{ i18n.t('admin.settings.passkeyHint.before') }} <code>{{ m.webAuthnRelyingPartyId }}</code>{{ i18n.t('admin.settings.passkeyHint.after') }}</p>
            <label class="field"><span>{{ i18n.t('admin.settings.webAuthnOrigins') }}</span>
              <textarea class="input" rows="5" name="webAuthnOrigins" [(ngModel)]="webAuthnOriginsInput"
                placeholder="https://app.example.com"></textarea>
            </label>
            @if (invalidOrigins().length) {
              <p class="hint warn" role="status">{{ i18n.t('admin.settings.invalidOrigins') }} <code>{{ invalidOrigins().join(', ') }}</code></p>
            }
            @if (!webAuthnOriginsInput.trim()) {
              <p class="hint warn" role="alert">{{ i18n.t('admin.settings.noOrigins') }}</p>
            }
            @if (m.webAuthnOriginsPendingRestart) {
              <p class="hint warn" role="status">{{ i18n.t('admin.settings.originsPendingRestart') }}</p>
            }

            <h2>{{ i18n.t('admin.settings.checklistTitle') }}</h2>
            <p class="hint">{{ i18n.t('admin.settings.checklistHint') }}</p>
            <ul class="checklist">
              <li>{{ i18n.t('admin.settings.checklist.mongo') }}</li>
              <li>{{ i18n.t('admin.settings.checklist.keys') }}</li>
              <li>{{ i18n.t('admin.settings.checklist.review') }}</li>
              <li>{{ i18n.t('admin.settings.checklist.smtp') }}</li>
              <li>{{ i18n.t('admin.settings.checklist.webauthn') }}</li>
            </ul>
          }

          @if (activeTab() === 'storage') {
            <h2>{{ i18n.t('admin.settings.fileStorage') }}</h2>
            <p class="hint">{{ i18n.t('admin.settings.storageHint') }}</p>
            <div class="grid">
              <label class="field"><span>{{ i18n.t('admin.settings.provider') }}</span>
                <select class="input" name="storageProvider" [(ngModel)]="m.storageProvider">
                  <option value="Local">{{ i18n.t('admin.settings.providerLocal') }}</option>
                  <option value="S3">Cloudflare R2 (S3)</option>
                </select></label>
            </div>
            @if (m.storageProvider === 'S3') {
              <div class="grid">
                <label class="field"><span>{{ i18n.t('admin.settings.endpointUrl') }} (https://&lt;account-id&gt;.r2.cloudflarestorage.com)</span>
                  <input class="input" type="text" name="s3Url" placeholder="https://….r2.cloudflarestorage.com"
                    [(ngModel)]="m.storageS3ServiceUrl" /></label>
                <label class="field"><span>{{ i18n.t('admin.settings.bucket') }}</span>
                  <input class="input" type="text" name="s3Bucket" [(ngModel)]="m.storageS3Bucket" /></label>
                <label class="field"><span>Access Key ID</span>
                  <input class="input" type="text" name="s3KeyId" autocomplete="off"
                    [(ngModel)]="m.storageS3AccessKeyId" /></label>
                <label class="field"><span>Secret Access Key {{ m.storageS3SecretAccessKeySet ? i18n.t('admin.settings.alreadySet') : '' }}</span>
                  <input class="input" type="password" name="s3Secret" autocomplete="new-password"
                    [placeholder]="m.storageS3SecretAccessKeySet ? '••••••••' : i18n.t('admin.settings.r2SecretPlaceholder')"
                    [(ngModel)]="storageS3SecretInput" /></label>
              </div>
            }

            <h2>{{ i18n.t('admin.settings.oauth') }}</h2>
            <p class="hint">{{ i18n.t('admin.settings.oauthHint.register') }} <code>{{ oauthCallbackUrl() }}</code>.
               {{ i18n.t('admin.settings.oauthHint.before') }} <em>"The redirect_uri is not associated with this application"</em>{{ i18n.t('admin.settings.oauthHint.after') }}</p>
            <label class="field"><span>{{ i18n.t('admin.settings.callbackBase') }}</span>
              <input class="input" type="url" name="oauthBase" placeholder="https://admin.keshavsingh.in"
                [(ngModel)]="m.oAuthCallbackBaseUrl" /></label>

            <div class="grid">
              <label class="field"><span>GitHub Client ID</span>
                <input class="input" type="text" name="ghClientId" autocomplete="off" [(ngModel)]="m.gitHubOAuthClientId" /></label>
              <label class="field"><span>GitHub Client Secret {{ m.gitHubOAuthClientSecretSet ? i18n.t('admin.settings.alreadySet') : '' }}</span>
                <input class="input" type="password" name="ghClientSecret" autocomplete="new-password"
                  [placeholder]="m.gitHubOAuthClientSecretSet ? '••••••••' : i18n.t('admin.settings.clientSecretPlaceholder')"
                  [(ngModel)]="gitHubOAuthClientSecretInput" /></label>
            </div>
            <label class="chk"><input type="checkbox" name="ghSocial" [(ngModel)]="m.gitHubSocialLoginEnabled" /> {{ i18n.t('admin.settings.offerSocial', { provider: 'GitHub' }) }}</label>

            <div class="grid">
              <label class="field"><span>LinkedIn Client ID</span>
                <input class="input" type="text" name="liClientId" autocomplete="off" [(ngModel)]="m.linkedInOAuthClientId" /></label>
              <label class="field"><span>LinkedIn Client Secret {{ m.linkedInOAuthClientSecretSet ? i18n.t('admin.settings.alreadySet') : '' }}</span>
                <input class="input" type="password" name="liClientSecret" autocomplete="new-password"
                  [placeholder]="m.linkedInOAuthClientSecretSet ? '••••••••' : i18n.t('admin.settings.clientSecretPlaceholder')"
                  [(ngModel)]="linkedInOAuthClientSecretInput" /></label>
            </div>
            <label class="chk"><input type="checkbox" name="liSocial" [(ngModel)]="m.linkedInSocialLoginEnabled" /> {{ i18n.t('admin.settings.offerSocial', { provider: 'LinkedIn' }) }}</label>
            <p class="hint">{{ i18n.t('admin.settings.linkedInHint.app') }}
               <a href="https://www.linkedin.com/developers/apps" target="_blank" rel="noopener noreferrer">linkedin.com/developers/apps<span class="sr-only"> {{ i18n.t('common.label.opensNewTab') }}</span></a>
               {{ i18n.t('admin.settings.linkedInHint.product') }} <code>Sign In with LinkedIn using OpenID Connect</code>
               {{ i18n.t('admin.settings.linkedInHint.scopes') }} <code>openid profile email</code>{{ i18n.t('admin.settings.linkedInHint.after') }}</p>
            <p class="hint">{{ i18n.t('admin.settings.socialNote') }}</p>

            <h2>{{ i18n.t('admin.settings.packageInventory') }}</h2>
            <p class="hint">{{ i18n.t('admin.settings.packagesHint.before') }} <a routerLink="/packages">{{ i18n.t('admin.nav.packages') }}</a> {{ i18n.t('admin.settings.packagesHint.after') }}</p>
            <label class="field"><span>{{ i18n.t('admin.settings.githubToken') }} {{ m.gitHubPackagesTokenSet ? i18n.t('admin.settings.alreadySet') : '' }}</span>
              <input class="input" type="password" name="ghToken" autocomplete="new-password"
                [placeholder]="m.gitHubPackagesTokenSet ? '••••••••' : 'ghp_… / github_pat_…'"
                [(ngModel)]="gitHubPackagesTokenInput" /></label>
            <p class="hint">{{ i18n.t('admin.settings.connectHint') }}</p>
            <button class="btn-secondary" type="button" [disabled]="!m.gitHubOAuthClientId || connectingGitHub()" (click)="connectGitHub()">
              {{ i18n.t(connectingGitHub() ? 'admin.settings.connecting' : 'admin.settings.connectGitHub') }}
            </button>

            <h3 class="sub">{{ i18n.t('admin.settings.reposToScan') }}</h3>
            <p class="hint">{{ i18n.t('admin.settings.reposHint') }}</p>
            @if (selectedRepos().length) {
              <div class="chips">
                @for (repo of selectedRepos(); track repo) {
                  <span class="chip">{{ repo }}<button type="button" [attr.aria-label]="i18n.t('admin.settings.removeRepo', { repo: repo })" (click)="toggleRepo(repo)">×</button></span>
                }
              </div>
            } @else {
              <p class="hint warn">{{ i18n.t('admin.settings.noReposSelected') }}</p>
            }
            <div class="repo-search">
              <label class="sr-only" for="set-repo-q">{{ i18n.t('admin.settings.searchRepos') }}</label>
              <input class="input" id="set-repo-q" type="search" name="repoQuery" [placeholder]="i18n.t('admin.settings.searchReposPlaceholder')"
                [(ngModel)]="repoQuery" (ngModelChange)="searchRepos()" />
              <button class="btn-secondary" type="button" [class.btn-spin]="reposLoading()" [disabled]="reposLoading()" (click)="searchRepos()">
                {{ reposLoading() ? i18n.t('common.state.loading') : i18n.t('admin.settings.reloadRepos') }}
              </button>
            </div>
            @if (repoResults().length) {
              <p class="hint" aria-live="polite">{{ i18n.t('admin.settings.reposCount', { n: repoResults().length, selected: selectedRepos().length }) }}</p>
              <div class="repo-list" role="group" [attr.aria-label]="i18n.t('admin.settings.repositories')">
                @for (repo of repoResults(); track repo) {
                  <label class="chk"><input type="checkbox" [checked]="isRepoSelected(repo)" (change)="toggleRepo(repo)" /> {{ repo }}</label>
                }
              </div>
            } @else if (reposFailed()) {
              <p class="hint warn" role="alert">{{ i18n.t('admin.settings.reposFailed') }}
                <button type="button" class="btn-link" (click)="searchRepos()">{{ i18n.t('common.actions.retry') }}</button></p>
            } @else if (!reposLoading()) {
              <p class="hint">{{ i18n.t('admin.settings.noRepos') }}</p>
            }
          }

          @if (activeTab() === 'integrations') {
            <div class="security-note">
              <strong>{{ i18n.t('admin.settings.vaultTitle') }}</strong>
              <p>{{ i18n.t('admin.settings.vaultBody') }}</p>
            </div>

            <div class="int-section">
              <div class="int-head">
                <div>
                  <h2>YouTube Data API v3</h2>
                  <p class="hint">{{ i18n.t('admin.settings.youtubeHint') }}</p>
                </div>
                <span class="status-pill" [class.ok]="m.youTubeApiKeySet">
                  {{ m.youTubeApiKeySet ? i18n.t('admin.settings.configuredMask', { mask: m.youTubeApiKeyMasked || '••••' }) : i18n.t('admin.settings.notSet') }}
                </span>
              </div>
              <div class="grid">
                <label class="field">
                  <span>{{ i18n.t('admin.settings.apiKeyKeep') }}</span>
                  <input class="input" type="password" name="ytApiKey" autocomplete="new-password"
                    [placeholder]="m.youTubeApiKeySet ? (m.youTubeApiKeyMasked || '••••••••') : 'AIzaSy…'"
                    [(ngModel)]="youTubeApiKeyInput" />
                </label>
              </div>
              @if (m.youTubeApiKeySet) {
                <label class="chk danger-chk"><input type="checkbox" name="clearYtKey" [(ngModel)]="clearYouTubeApiKey" /> {{ i18n.t('admin.settings.removeOnSave', { name: 'YouTube API Key' }) }}</label>
              }
            </div>

            <div class="int-section">
              <div class="int-head">
                <div>
                  <h2>Google / YouTube OAuth App</h2>
                  <p class="hint">{{ i18n.t('admin.settings.googleHint') }}</p>
                </div>
                <span class="status-pill" [class.ok]="m.googleOAuthClientId && m.googleOAuthClientSecretSet">
                  {{ m.googleOAuthClientId && m.googleOAuthClientSecretSet
                    ? i18n.t('admin.settings.configuredMask', { mask: m.googleOAuthClientSecretMasked || '••••' })
                    : (m.googleOAuthClientId ? i18n.t('admin.settings.partialSecret') : i18n.t('admin.settings.notSet')) }}
                </span>
              </div>
              <div class="grid">
                <label class="field">
                  <span>Google OAuth Client ID</span>
                  <input class="input" type="text" name="googleClientId" autocomplete="off"
                    placeholder="123456-abc.apps.googleusercontent.com"
                    [(ngModel)]="m.googleOAuthClientId" />
                </label>
                <label class="field">
                  <span>Google OAuth Client Secret {{ i18n.t('admin.settings.leaveBlankKeep') }}</span>
                  <input class="input" type="password" name="googleClientSecret" autocomplete="new-password"
                    [placeholder]="m.googleOAuthClientSecretSet ? (m.googleOAuthClientSecretMasked || '••••••••') : 'GOCSPX-…'"
                    [(ngModel)]="googleOAuthClientSecretInput" />
                </label>
              </div>
              @if (m.googleOAuthClientSecretSet) {
                <label class="chk danger-chk"><input type="checkbox" name="clearGoogleSecret" [(ngModel)]="clearGoogleOAuthClientSecret" /> {{ i18n.t('admin.settings.removeOnSave', { name: 'Google OAuth Client Secret' }) }}</label>
              }
            </div>

            <div class="int-section">
              <div class="int-head">
                <div>
                  <h2>{{ i18n.t('admin.settings.adsenseTitle') }}</h2>
                  <p class="hint">{{ i18n.t('admin.settings.adsenseHint') }}</p>
                </div>
                <span class="status-pill" [class.ok]="!!m.adSenseClientId || m.jamendoClientIdSet">
                  {{ m.adSenseClientId ? m.adSenseClientId : (m.jamendoClientIdSet ? i18n.t('admin.settings.jamendoSet') : i18n.t('admin.settings.notSet')) }}
                </span>
              </div>
              <div class="grid">
                <label class="field">
                  <span>Google AdSense Publisher ID</span>
                  <input class="input" type="text" name="adsenseId" autocomplete="off"
                    placeholder="ca-pub-1234567890123456"
                    [(ngModel)]="m.adSenseClientId" />
                </label>
                <label class="field">
                  <span>Jamendo Client ID {{ m.jamendoClientIdSet ? '(' + (m.jamendoClientIdMasked || i18n.t('admin.settings.set')) + ')' : '' }}</span>
                  <input class="input" type="password" name="jamendoId" autocomplete="new-password"
                    [placeholder]="m.jamendoClientIdSet ? (m.jamendoClientIdMasked || '••••••••') : 'Jamendo client_id'"
                    [(ngModel)]="jamendoClientIdInput" />
                </label>
              </div>
              @if (m.jamendoClientIdSet) {
                <label class="chk danger-chk"><input type="checkbox" name="clearJamendo" [(ngModel)]="clearJamendoClientId" /> {{ i18n.t('admin.settings.removeOnSave', { name: 'Jamendo Client ID' }) }}</label>
              }
            </div>

            <div class="int-section">
              <div class="int-head">
                <div>
                  <h2>{{ i18n.t('admin.settings.aiTitle') }}</h2>
                  <p class="hint">{{ i18n.t('admin.settings.aiHint') }}</p>
                </div>
                <span class="status-pill" [class.ok]="countSetAiKeys(m) > 0">{{ i18n.t('admin.settings.aiConfigured', { n: countSetAiKeys(m), total: m.aiProviderKeys.length }) }}</span>
              </div>
              <div class="table-wrap">
                <table class="tbl">
                  <caption class="sr-only">{{ i18n.t('admin.settings.aiTitle') }}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{{ i18n.t('admin.settings.provider') }}</th>
                      <th scope="col">{{ i18n.t('admin.settings.col.capability') }}</th>
                      <th scope="col">{{ i18n.t('admin.settings.col.status') }}</th>
                      <th scope="col">{{ i18n.t('admin.settings.col.newKey') }}</th>
                      <th scope="col">{{ i18n.t('admin.settings.col.clear') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (p of m.aiProviderKeys; track p.providerId) {
                      <tr>
                        <td>
                          <strong>{{ p.label }}</strong>
                          <div class="sub-hint">{{ p.hint }}
                            @if (p.keyUrl) {
                              <a [href]="p.keyUrl" target="_blank" rel="noopener noreferrer">{{ i18n.t('admin.settings.getKey') }} <span aria-hidden="true">↗</span><span class="sr-only">{{ i18n.t('admin.settings.getKeyFor', { name: p.label }) }}</span></a>
                            }
                          </div>
                        </td>
                        <td><span class="cap-badge">{{ p.capability }}</span></td>
                        <td>
                          <span class="status-pill" [class.ok]="p.keySet">
                            {{ p.keySet ? (p.maskedKey || i18n.t('admin.settings.set')) : i18n.t('admin.settings.notSet') }}
                          </span>
                        </td>
                        <td>
                          <input class="input" type="password" [name]="'aiKey_' + p.providerId" autocomplete="new-password"
                            [attr.aria-label]="i18n.t('admin.settings.newKeyFor', { name: p.label })"
                            [placeholder]="p.keySet ? (p.maskedKey || '••••••••') : i18n.t('admin.settings.pasteKey')"
                            [ngModel]="aiKeyInputs[p.providerId] || ''"
                            (ngModelChange)="aiKeyInputs[p.providerId] = $event" />
                        </td>
                        <td>
                          @if (p.keySet) {
                            <label class="chk compact-chk">
                              <input type="checkbox" [name]="'clearAi_' + p.providerId"
                                [checked]="clearAiIds.has(p.providerId)"
                                (change)="toggleClearAiKey(p.providerId)" [attr.aria-label]="i18n.t('admin.settings.removeKeyFor', { name: p.label })" />
                              <span aria-hidden="true">{{ i18n.t('admin.settings.remove') }}</span>
                            </label>
                          } @else {
                            <span class="muted-dash" [attr.aria-label]="i18n.t('admin.settings.nothingToClear')">—</span>
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>
          }

          <div class="foot">
            <button class="btn-primary" type="submit" [class.btn-spin]="busy()" [disabled]="busy()">{{ i18n.t(busy() ? 'admin.common.saving' : 'admin.settings.save') }}</button>
            @if (f.dirty && !busy()) { <span class="dirty" role="status">{{ i18n.t('admin.common.unsavedChanges') }}</span> }
            <span class="grow"></span>
            <span class="updated">{{ i18n.t('admin.settings.lastUpdated', { time: dt(m.updatedAt) }) }}</span>
          </div>
        </form>
      } @else {
        <div class="card load-fail" role="alert">
          <strong>{{ i18n.t('admin.settings.loadFailed') }}</strong>
          <button type="button" class="btn-secondary" (click)="reload()">{{ i18n.t('common.actions.retry') }}</button>
        </div>
      }
    </div>
  `,
  styles: [`
    .set-wrap { width: min(980px, 100%); margin: 0 auto; padding: var(--space-4); display: grid; gap: var(--space-4); }
    .head { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--space-3); flex-wrap: wrap; }
    .head-copy { display: grid; gap: var(--space-1); }
    .subtitle { margin: 0; }
    .head-actions { display: flex; gap: var(--space-2); }
    .icon-btn { font-size: 1.05rem; line-height: 1; }
    .icon-btn:hover:not(:disabled) { background: var(--brand-soft); border-color: var(--brand); color: var(--brand); }
    .spin { display: inline-block; animation: spin 0.8s linear infinite; }
    .dismiss { width: 1.75rem; height: 1.75rem; border-color: transparent; background: transparent; color: inherit; }
    .tooltip { position: relative; }
    .tooltip::after { content: attr(data-tip); position: absolute; left: 50%; top: calc(100% + 7px);
      transform: translateX(-50%); background: var(--text-strong); color: var(--surface); border-radius: var(--radius-sm);
      padding: 0.3rem 0.55rem; font-size: var(--text-xs); white-space: nowrap; opacity: 0; pointer-events: none;
      transition: opacity var(--transition-fast); z-index: 8; }
    .tooltip:hover::after, .tooltip:focus-visible::after { opacity: 1; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .tabs { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .tab { display: inline-flex; align-items: center; gap: var(--space-2); padding: 0.5rem 0.9rem; border: 1px solid var(--border);
      border-radius: var(--radius-md); background: var(--surface); color: var(--muted); font: inherit; font-weight: 600; cursor: pointer; }
    .tab:hover { color: var(--text); border-color: var(--brand-border); }
    .tab.active { background: var(--brand); color: var(--brand-text); border-color: var(--brand); }
    .tab-count { font-size: var(--text-xs); padding: 0.05rem 0.42rem; border-radius: var(--radius-pill); background: color-mix(in srgb, currentColor 18%, transparent); }
    .card { padding: var(--space-5); }
    .card h2 { font-size: var(--text-md); margin: var(--space-5) 0 var(--space-3); padding-top: var(--space-4); border-top: 1px solid var(--border); }
    .card h2:first-of-type, .int-head h2 { margin-top: 0; padding-top: 0; border-top: 0; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--space-3); }
    .field { margin-bottom: var(--space-2); }
    .err { display: block; margin-top: var(--space-1); color: var(--danger); font-size: var(--text-sm); }
    .input[aria-invalid='true'] { border-color: var(--danger); }
    .hint { margin: 0 0 var(--space-2); line-height: 1.45; }
    .hint.warn { color: var(--warning); }
    .sub-hint { color: var(--muted); font-size: var(--text-xs); margin-top: 0.15rem; }
    .sub-hint a { margin-left: 0.35rem; }
    .security-note { border: 1px solid var(--brand-border); background: var(--brand-soft); border-radius: var(--radius-md); padding: var(--space-3) var(--space-4); margin-bottom: var(--space-4); }
    .security-note p { margin: 0.35rem 0 0; color: var(--muted); }
    .int-section { border: 1px solid var(--border); border-radius: var(--radius-md); padding: var(--space-4); margin-bottom: var(--space-4); background: var(--surface-2); }
    .int-head { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--space-3); flex-wrap: wrap; margin-bottom: var(--space-3); }
    .int-head h2 { margin-bottom: var(--space-1); }
    .status-pill { display: inline-flex; padding: 0.2rem 0.6rem; border-radius: var(--radius-pill); font-size: var(--text-xs); font-weight: 600;
      border: 1px solid var(--border); background: var(--surface); color: var(--muted); white-space: nowrap; }
    .status-pill.ok { border-color: var(--success-border); background: var(--success-soft); color: var(--success); }
    .cap-badge { display: inline-block; padding: 0.15rem 0.45rem; border-radius: var(--radius-sm); font-size: var(--text-xs); font-weight: 600; border: 1px solid var(--border); background: var(--surface-2); }
    .muted-dash { color: var(--faint); }
    .card h3.sub { font-size: var(--text-md); margin: var(--space-4) 0 var(--space-2); }
    .chips { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: var(--space-2); }
    .chip { background: var(--brand-soft); color: var(--brand); }
    .chip button { border: none; background: none; color: inherit; cursor: pointer; font-size: 0.95rem; line-height: 1; padding: 0 0.15rem; }
    .repo-search { display: flex; gap: var(--space-2); align-items: center; margin-bottom: var(--space-2); }
    .repo-list { max-height: 220px; overflow: auto; border: 1px solid var(--border); border-radius: var(--radius-md); padding: var(--space-2); }
    .table-wrap { padding: 0; box-shadow: none; }
    .tbl .input { min-width: 180px; }
    .checklist { margin: 0 0 var(--space-3) 1.2rem; }
    .chk { display: flex; margin: var(--space-2) 0; cursor: pointer; }
    .chk.compact-chk { margin: 0; font-size: var(--text-sm); }
    .chk.danger-chk { color: var(--danger); font-size: var(--text-sm); }
    .hidden-input { display: none; }
    .foot { position: sticky; bottom: 0; z-index: 3; display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap;
      margin: var(--space-5) calc(-1 * var(--space-5)) calc(-1 * var(--space-5)); padding: var(--space-3) var(--space-5);
      border-top: 1px solid var(--border); background: var(--surface); border-radius: 0 0 var(--radius-lg) var(--radius-lg); }
    .dirty { color: var(--warning); font-size: var(--text-sm); font-weight: 600; }
    .updated { color: var(--faint); font-size: var(--text-sm); }
    .load-fail { display: grid; justify-items: center; gap: var(--space-3); text-align: center; }
    @media (max-width: 600px) {
      .set-wrap { padding: var(--space-2); }
      .card { padding: var(--space-4); }
      .foot { margin: var(--space-4) calc(-1 * var(--space-4)) calc(-1 * var(--space-4)); padding: var(--space-3) var(--space-4); }
    }
`]
})
export class SettingsComponent implements OnInit {
  private api = inject(SettingsService);
  private config = inject(ConfigService);
  private packages = inject(PackageInventoryService);
  private route = inject(ActivatedRoute);
  protected readonly i18n = inject(I18nService);
  protected readonly sessionFields = SESSION_FIELDS;
  protected readonly securityFields = SECURITY_FIELDS;

  readonly model = signal<SettingsView | null>(null);
  readonly websites = signal<WebsiteLinkView[]>([]);
  /** Write-only draft for the R2 secret access key; blank means "leave the stored secret unchanged". */
  storageS3SecretInput = '';
  /** Write-only draft for the GitHub Packages token; blank means "leave the stored token unchanged". */
  gitHubPackagesTokenInput = '';
  /** Write-only draft for the GitHub OAuth Client Secret; blank means "leave the stored secret unchanged". */
  gitHubOAuthClientSecretInput = '';
  /** Write-only draft for the LinkedIn OAuth Client Secret; blank means "leave the stored secret unchanged". */
  linkedInOAuthClientSecretInput = '';
  /** Central third-party integration secret drafts (never pre-populated from API). */
  youTubeApiKeyInput = '';
  clearYouTubeApiKey = false;
  googleOAuthClientSecretInput = '';
  clearGoogleOAuthClientSecret = false;
  jamendoClientIdInput = '';
  clearJamendoClientId = false;
  aiKeyInputs: Record<string, string> = {};
  clearAiIds = new Set<string>();
  webAuthnOriginsInput = '';
  readonly activeTab = signal<SettingsTab>('general');
  /** `label` is a translation key, resolved in the template so it follows a language switch. */
  readonly tabs: ReadonlyArray<{ id: SettingsTab; label: string }> = [
    { id: 'general', label: 'admin.settings.tab.general' },
    { id: 'storage', label: 'admin.settings.tab.storage' },
    { id: 'integrations', label: 'admin.settings.tab.integrations' },
  ];
  readonly reposFailed = signal(false);
  readonly connectingGitHub = signal(false);

  /** Repository picker for the Packages scan. `selectedRepos` is what gets saved; `repoResults` is
   *  just the searchable candidate list read from GitHub. */
  readonly selectedRepos = signal<string[]>([]);
  readonly repoResults = signal<string[]>([]);
  readonly reposLoading = signal(false);
  repoQuery = '';
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly message = signal<UiMessage | null>(null);
  readonly ok = signal(false);

  ngOnInit(): void {
    const requestedTab = this.route.snapshot.queryParamMap.get('tab');
    if (requestedTab === 'general' || requestedTab === 'storage' || requestedTab === 'integrations') {
      this.activeTab.set(requestedTab);
    }

    this.reload();

    const githubResult = this.route.snapshot.queryParamMap.get('github');
    if (githubResult === 'connected') { this.ok.set(true); this.message.set(msgKey('admin.settings.msg.githubConnected')); }
    else if (githubResult === 'error') { this.ok.set(false); this.message.set(msgKey('admin.settings.msg.githubFailed')); }
  }

  setTab(tab: SettingsTab): void {
    this.activeTab.set(tab);
  }

  /** WAI-ARIA tabs pattern: arrows/Home/End move between tabs and move focus with the selection. */
  onTabKey(event: KeyboardEvent): void {
    const ids = this.tabs.map(t => t.id);
    const i = ids.indexOf(this.activeTab());
    let next = -1;
    if (event.key === 'ArrowRight') next = (i + 1) % ids.length;
    else if (event.key === 'ArrowLeft') next = (i - 1 + ids.length) % ids.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = ids.length - 1;
    if (next < 0) return;
    event.preventDefault();
    this.setTab(ids[next]);
    document.getElementById('set-tab-' + ids[next])?.focus();
  }

  /** A message in the active language: a translation key, or the API's own text as sent. */
  say(m: UiMessage | null): string {
    if (!m) return '';
    return m.text ?? this.i18n.t(m.key ?? '', m.params);
  }

  /** Date/time in the active language. */
  dt(value: string | Date | null | undefined): string {
    return formatDateTime(value, this.i18n.locale(), 'medium');
  }

  outOfRange(value: unknown, min: number, max: number): boolean {
    const n = Number(value);
    return value === null || value === '' || !Number.isInteger(n) || n < min || n > max;
  }

  /** Origins that aren't a bare `https://host[:port]` — flagged, not blocked; the server has the final say. */
  invalidOrigins(): string[] {
    return this.webAuthnOriginsInput.split(/\r?\n/).map(o => o.trim()).filter(Boolean)
      .filter(o => !/^https:\/\/[^\s/?#]+$/i.test(o));
  }

  toggleClearAiKey(providerId: string): void {
    if (this.clearAiIds.has(providerId)) this.clearAiIds.delete(providerId);
    else this.clearAiIds.add(providerId);
  }

  countSetAiKeys(m: SettingsView): number {
    return (m.aiProviderKeys ?? []).filter(k => k.keySet).length;
  }

  configuredIntegrationCount(m: SettingsView): number {
    let count = 0;
    if (m.youTubeApiKeySet) count++;
    if (m.googleOAuthClientId && m.googleOAuthClientSecretSet) count++;
    if (m.adSenseClientId) count++;
    if (m.jamendoClientIdSet) count++;
    count += this.countSetAiKeys(m);
    return count;
  }

  /** The exact URL to register with every OAuth provider. Kept canonical and server-driven so it is
   *  stable across every host in the keshavsingh.in family. */
  oauthCallbackUrl(): string {
    const configured = this.model()?.oAuthCallbackUrl?.trim();
    if (configured) return configured;
    return `${new URL(environment.apiUrl, window.location.origin).origin}/api/oauth/callback`;
  }

  isRepoSelected(repo: string): boolean {
    return this.selectedRepos().includes(repo);
  }

  /** Toggling only edits the draft — nothing is scanned until the settings are saved. */
  toggleRepo(repo: string): void {
    const current = this.selectedRepos();
    this.selectedRepos.set(current.includes(repo) ? current.filter(x => x !== repo) : [...current, repo].sort());
  }

  searchRepos(): void {
    this.reposLoading.set(true);
    this.reposFailed.set(false);
    this.packages.repositories(this.repoQuery.trim()).subscribe({
      next: repos => { this.repoResults.set(repos); this.reposLoading.set(false); },
      error: () => { this.repoResults.set([]); this.reposLoading.set(false); this.reposFailed.set(true); },
    });
  }

  connectGitHub(): void {
    this.connectingGitHub.set(true);
    this.api.startGitHubOAuth().subscribe({
      next: res => { window.location.href = res.authorizeUrl; },
      error: (err: HttpErrorResponse) => { this.connectingGitHub.set(false); this.fail(err, 'admin.settings.err.githubStart'); },
    });
  }

  /** (Re)loads the settings from the server — also driven by the ↻ button. */
  reload(): void {
    this.loading.set(true);
    this.message.set(null);
    forkJoin({ settings: this.api.get(), websites: this.api.listWebsites() }).subscribe({
      next: ({ settings, websites }) => {
        this.model.set(settings);
        this.websites.set(websites);
        this.selectedRepos.set([...settings.packageInventoryRepositories].sort());
        this.webAuthnOriginsInput = settings.webAuthnOrigins.join('\n');
        this.clearSecretDrafts();
        this.loading.set(false);
        this.searchRepos();
      },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        this.fail(err, 'admin.settings.err.load');
      },
    });
  }

  save(form?: NgForm): void {
    const m = this.model();
    if (!m) return;
    const bad = NUMBER_FIELDS.some(f => this.outOfRange(m[f.key], f.min, f.max));
    if (bad) {
      this.ok.set(false);
      // The offending field may be on another tab; jump there so its inline message is visible.
      if (this.activeTab() !== 'general') this.setTab('general');
      this.message.set(msgKey('admin.settings.err.outOfRange'));
      return;
    }
    this.busy.set(true);
    this.message.set(null);
    this.api.update(this.toUpdateRequest(m)).subscribe({
      next: s => {
        this.busy.set(false);
        this.model.set(s);
        this.selectedRepos.set([...s.packageInventoryRepositories].sort());
        this.webAuthnOriginsInput = s.webAuthnOrigins.join('\n');
        this.clearSecretDrafts();
        this.config.refresh(); // Propagate launcher/branding changes to the cached central config.
        form?.form.markAsPristine();
        this.ok.set(true);
        this.message.set(msgKey(s.webAuthnOriginsPendingRestart
          ? 'admin.settings.msg.savedRestart'
          : 'admin.settings.msg.saved'));
      },
      error: (err: HttpErrorResponse) => { this.busy.set(false); this.fail(err, 'admin.settings.err.save'); },
    });
  }

  exportConfig(): void {
    const m = this.model();
    if (!m) return;

    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: this.toUpdateRequest(m),
      websites: this.websites().map(w => ({
        key: w.key,
        name: w.name,
        url: w.url,
        isEnabled: w.isEnabled,
        sortOrder: w.sortOrder,
      })),
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `admin-config-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);

    this.ok.set(true);
    this.message.set(msgKey('admin.settings.msg.exported'));
  }

  async importConfig(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    try {
      this.busy.set(true);
      this.message.set(null);
      const text = await file.text();
      const raw = JSON.parse(text) as SettingsImportPayload;

      const current = this.model();
      if (!current) throw new Error(this.i18n.t('admin.settings.err.notLoaded'));

      const merged: SettingsView = {
        ...current,
        ...(raw.settings ?? {}),
      };
      this.webAuthnOriginsInput = (merged.webAuthnOrigins ?? []).join('\n');

      const savedSettings = await firstValueFrom(this.api.update(this.toUpdateRequest(merged)));
      this.model.set(savedSettings);
      this.webAuthnOriginsInput = savedSettings.webAuthnOrigins.join('\n');

      if (Array.isArray(raw.websites) && raw.websites.length > 0) {
        await this.upsertImportedWebsites(raw.websites);
      }

      const refreshedSites = await firstValueFrom(this.api.listWebsites());
      this.websites.set(refreshedSites);
      this.config.refresh();

      this.ok.set(true);
      this.message.set(msgKey('admin.settings.msg.imported'));
    } catch (err) {
      this.ok.set(false);
      // A JSON syntax error's message is the engine's English, so name the failure in our own words.
      this.message.set(err instanceof HttpErrorResponse
        ? msgFromError(err.error?.error, 'admin.settings.err.import')
        : err instanceof SyntaxError
          ? msgKey('admin.settings.err.importJson')
          : err instanceof Error ? { text: err.message } : msgKey('admin.settings.err.import'));
    } finally {
      this.busy.set(false);
      input.value = '';
    }
  }

  private async upsertImportedWebsites(imported: Array<Partial<WebsiteLinkView>>): Promise<void> {
    const existingByKey = new Map(this.websites().map(w => [w.key.toLowerCase(), w]));

    for (const item of imported) {
      const payload = this.normalizeWebsite(item);
      if (!payload) continue;

      const existing = existingByKey.get(payload.key.toLowerCase());
      if (existing) {
        await firstValueFrom(this.api.updateWebsite(existing.id, payload));
      } else {
        await firstValueFrom(this.api.createWebsite(payload));
      }
    }
  }

  private normalizeWebsite(item: Partial<WebsiteLinkView>): UpsertWebsiteLinkRequest | null {
    const key = String(item.key ?? '').trim();
    const name = String(item.name ?? '').trim();
    const url = String(item.url ?? '').trim();
    if (!key || !name || !url) return null;

    return {
      key,
      name,
      url,
      isEnabled: item.isEnabled ?? true,
      sortOrder: Number(item.sortOrder ?? 100),
      defaultLocale: item.defaultLocale,
      enabledLocales: item.enabledLocales,
      allowVisitorLanguageSwitch: item.allowVisitorLanguageSwitch,
      showLanguagePicker: item.showLanguagePicker,
      forceLocale: item.forceLocale,
    };
  }

  private toUpdateRequest(m: SettingsView) {
    return {
      siteTitle: m.siteTitle,
      blogUrl: m.blogUrl,
      blogAdminUrl: m.blogAdminUrl,
      emailTwoFactorEnabled: m.emailTwoFactorEnabled,
      smsTwoFactorEnabled: m.smsTwoFactorEnabled,
      accessTokenMinutes: Number(m.accessTokenMinutes),
      refreshTokenDays: Number(m.refreshTokenDays),
      twoFactorTokenMinutes: Number(m.twoFactorTokenMinutes),
      enforceSingleSessionPerUser: m.enforceSingleSessionPerUser,
      refreshTokenRetentionDays: Number(m.refreshTokenRetentionDays),
      analyticsRetentionDays: Number(m.analyticsRetentionDays),
      loginAuditRetentionDays: Number(m.loginAuditRetentionDays),
      adminAuditRetentionDays: Number(m.adminAuditRetentionDays),
      emailOtpMinutes: Number(m.emailOtpMinutes),
      maxFailedLoginAttempts: Number(m.maxFailedLoginAttempts),
      lockoutMinutes: Number(m.lockoutMinutes),
      backupCodeCount: Number(m.backupCodeCount),
      storageProvider: m.storageProvider,
      storageS3ServiceUrl: m.storageS3ServiceUrl,
      storageS3Bucket: m.storageS3Bucket,
      storageS3AccessKeyId: m.storageS3AccessKeyId,
      ...(this.storageS3SecretInput ? { storageS3SecretAccessKey: this.storageS3SecretInput } : {}),
      ...(this.gitHubPackagesTokenInput ? { gitHubPackagesToken: this.gitHubPackagesTokenInput } : {}),
      oAuthCallbackBaseUrl: m.oAuthCallbackBaseUrl ?? '',
      gitHubOAuthClientId: m.gitHubOAuthClientId,
      ...(this.gitHubOAuthClientSecretInput ? { gitHubOAuthClientSecret: this.gitHubOAuthClientSecretInput } : {}),
      gitHubSocialLoginEnabled: m.gitHubSocialLoginEnabled,
      linkedInSocialLoginEnabled: m.linkedInSocialLoginEnabled,
      linkedInOAuthClientId: m.linkedInOAuthClientId,
      ...(this.linkedInOAuthClientSecretInput ? { linkedInOAuthClientSecret: this.linkedInOAuthClientSecretInput } : {}),
      packageInventoryRepositories: this.selectedRepos(),
      webAuthnOrigins: this.webAuthnOriginsInput.split(/\r?\n/).map(origin => origin.trim()).filter(Boolean),
      ...(this.youTubeApiKeyInput.trim() ? { youTubeApiKey: this.youTubeApiKeyInput.trim() } : {}),
      ...(this.clearYouTubeApiKey ? { clearYouTubeApiKey: true } : {}),
      googleOAuthClientId: (m.googleOAuthClientId ?? '').trim(),
      ...(this.googleOAuthClientSecretInput.trim() ? { googleOAuthClientSecret: this.googleOAuthClientSecretInput.trim() } : {}),
      ...(this.clearGoogleOAuthClientSecret ? { clearGoogleOAuthClientSecret: true } : {}),
      adSenseClientId: (m.adSenseClientId ?? '').trim(),
      ...(this.jamendoClientIdInput.trim() ? { jamendoClientId: this.jamendoClientIdInput.trim() } : {}),
      ...(this.clearJamendoClientId ? { clearJamendoClientId: true } : {}),
      ...(Object.keys(this.collectAiKeyUpdates()).length ? { aiProviderKeys: this.collectAiKeyUpdates() } : {}),
      ...(this.clearAiIds.size ? { clearAiProviderIds: [...this.clearAiIds] } : {}),
    };
  }

  private collectAiKeyUpdates(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [id, raw] of Object.entries(this.aiKeyInputs)) {
      const cleaned = (raw ?? '').trim();
      if (cleaned) out[id] = cleaned;
    }
    return out;
  }

  private clearSecretDrafts(): void {
    this.storageS3SecretInput = '';
    this.gitHubPackagesTokenInput = '';
    this.gitHubOAuthClientSecretInput = '';
    this.linkedInOAuthClientSecretInput = '';
    this.youTubeApiKeyInput = '';
    this.clearYouTubeApiKey = false;
    this.googleOAuthClientSecretInput = '';
    this.clearGoogleOAuthClientSecret = false;
    this.jamendoClientIdInput = '';
    this.clearJamendoClientId = false;
    this.aiKeyInputs = {};
    this.clearAiIds.clear();
  }

  /** Shows the API's own message when it sent one, otherwise the fallback key. */
  private fail(err: HttpErrorResponse, fallbackKey: string): void {
    this.ok.set(false);
    this.message.set(msgFromError(err.error?.error, fallbackKey));
  }
}
