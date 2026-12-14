import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule, NgForm } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, forkJoin } from 'rxjs';
import { SettingsService } from '../../core/services/settings.service';
import { ConfigService } from '../../core/services/config.service';
import { PackageInventoryService } from '../../core/services/package-inventory.service';
import { environment } from '../../../environments/environment';
import { SettingsView, UpsertWebsiteLinkRequest, WebsiteLinkView } from '../../core/models/settings.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';

type SettingsTab = 'general' | 'storage' | 'integrations';

/** The numeric fields and their allowed ranges — the same bounds the inputs advertise. */
const NUMBER_RANGES: ReadonlyArray<[keyof SettingsView, number, number]> = [
  ['accessTokenMinutes', 1, 240], ['refreshTokenDays', 1, 90], ['twoFactorTokenMinutes', 1, 30],
  ['refreshTokenRetentionDays', 1, 365], ['analyticsRetentionDays', 1, 3650], ['loginAuditRetentionDays', 1, 3650],
  ['adminAuditRetentionDays', 1, 3650], ['maxFailedLoginAttempts', 1, 20], ['lockoutMinutes', 1, 1440],
  ['emailOtpMinutes', 1, 60], ['backupCodeCount', 5, 20],
];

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
  imports: [DatePipe, FormsModule, RouterLink, LoadingStateComponent],
  template: `
    <div class="set-wrap">
      <header class="head">
        <div class="head-copy">
          <h1 class="page-title">Settings</h1>
          <p class="subtitle">Runtime identity-provider configuration. Changes apply live — no redeploy needed.</p>
        </div>
        <div class="head-actions">
          <button class="icon-btn tooltip" type="button" data-tip="Reload settings"
            aria-label="Reload settings" [disabled]="loading() || busy()" (click)="reload()"><span aria-hidden="true" [class.spin]="loading()">↻</span></button>
          <button class="icon-btn tooltip" type="button" data-tip="Export config"
            aria-label="Export config as JSON" [disabled]="loading() || busy() || !model()" (click)="exportConfig()"><span aria-hidden="true">⤓</span></button>
          <button class="icon-btn tooltip" type="button" data-tip="Import config"
            aria-label="Import config from a JSON file" [disabled]="loading() || busy() || !model()" (click)="importInput.click()"><span aria-hidden="true">⤒</span></button>
          <input #importInput type="file" accept="application/json" class="hidden-input" tabindex="-1" aria-hidden="true" (change)="importConfig($event)" />
        </div>
      </header>
      @if (message()) {
        <div class="banner" [class.ok]="ok()" [attr.role]="ok() ? 'status' : 'alert'">
          <span class="grow">{{ message() }}</span>
          <button type="button" class="icon-btn dismiss" aria-label="Dismiss message" (click)="message.set(null)">×</button>
        </div>
      }

      @if (loading()) {
        <app-loading-state mode="list" [count]="5" title="Loading settings…" />
      } @else if (model(); as m) {
        <div class="tabs" role="tablist" aria-label="Settings sections" (keydown)="onTabKey($event)">
          @for (t of tabs; track t.id) {
            <button type="button" role="tab" class="tab" [id]="'set-tab-' + t.id" aria-controls="set-panel"
              [class.active]="activeTab() === t.id" [attr.aria-selected]="activeTab() === t.id"
              [attr.tabindex]="activeTab() === t.id ? 0 : -1" (click)="setTab(t.id)">
              {{ t.label }}
              @if (t.id === 'integrations') {
                <span class="tab-count" [attr.aria-label]="configuredIntegrationCount(m) + ' configured'">{{ configuredIntegrationCount(m) }}</span>
              }
            </button>
          }
        </div>

        <form class="card" #f="ngForm" (ngSubmit)="save(f)" novalidate id="set-panel" role="tabpanel"
              [attr.aria-labelledby]="'set-tab-' + activeTab()" [attr.aria-busy]="busy()">
          @if (activeTab() === 'general') {
            <h2>General</h2>
            <label class="field"><span>Site title</span>
              <input class="input" type="text" name="title" [(ngModel)]="m.siteTitle" /></label>

            <h2>Launcher links</h2>
            <p class="hint">Shared with every keshavsingh.in app via the public config endpoint —
               no need to set these per app. Must be https keshavsingh.in addresses.</p>
            <div class="grid">
              <label class="field"><span>Blog URL</span>
                <input class="input" type="url" name="blog" [(ngModel)]="m.blogUrl" /></label>
              <label class="field"><span>Blog admin URL</span>
                <input class="input" type="url" name="blogadmin" [(ngModel)]="m.blogAdminUrl" /></label>
            </div>

            <h2>Applications</h2>
            <p class="hint">Application registry, access counts, and website content are managed together on the <a routerLink="/website">Websites</a> page.</p>

            <h2>Session lifetime</h2>
            <p class="hint">These values are stored in Mongo and affect newly issued tokens. Existing tokens keep their current expiry.</p>
            <div class="grid">
              <label class="field"><span>Access token lifetime (minutes) <small class="faint">(1–240)</small></span>
                <input class="input" type="number" min="1" max="240" step="1" name="atm" [(ngModel)]="m.accessTokenMinutes"
                  [attr.aria-invalid]="outOfRange(m.accessTokenMinutes, 1, 240)" [attr.aria-describedby]="outOfRange(m.accessTokenMinutes, 1, 240) ? 'set-atm-err' : null" />
                @if (outOfRange(m.accessTokenMinutes, 1, 240)) { <small id="set-atm-err" class="err">Enter a whole number from 1 to 240.</small> }</label>
              <label class="field"><span>Refresh token lifetime (days) <small class="faint">(1–90)</small></span>
                <input class="input" type="number" min="1" max="90" step="1" name="rtd" [(ngModel)]="m.refreshTokenDays"
                  [attr.aria-invalid]="outOfRange(m.refreshTokenDays, 1, 90)" [attr.aria-describedby]="outOfRange(m.refreshTokenDays, 1, 90) ? 'set-rtd-err' : null" />
                @if (outOfRange(m.refreshTokenDays, 1, 90)) { <small id="set-rtd-err" class="err">Enter a whole number from 1 to 90.</small> }</label>
              <label class="field"><span>2FA step token lifetime (minutes) <small class="faint">(1–30)</small></span>
                <input class="input" type="number" min="1" max="30" step="1" name="tft" [(ngModel)]="m.twoFactorTokenMinutes"
                  [attr.aria-invalid]="outOfRange(m.twoFactorTokenMinutes, 1, 30)" [attr.aria-describedby]="outOfRange(m.twoFactorTokenMinutes, 1, 30) ? 'set-tft-err' : null" />
                @if (outOfRange(m.twoFactorTokenMinutes, 1, 30)) { <small id="set-tft-err" class="err">Enter a whole number from 1 to 30.</small> }</label>
              <label class="field"><span>Refresh token retention (days) <small class="faint">(1–365)</small></span>
                <input class="input" type="number" min="1" max="365" step="1" name="rtr" [(ngModel)]="m.refreshTokenRetentionDays"
                  [attr.aria-invalid]="outOfRange(m.refreshTokenRetentionDays, 1, 365)" [attr.aria-describedby]="outOfRange(m.refreshTokenRetentionDays, 1, 365) ? 'set-rtr-err' : null" />
                @if (outOfRange(m.refreshTokenRetentionDays, 1, 365)) { <small id="set-rtr-err" class="err">Enter a whole number from 1 to 365.</small> }</label>
              <label class="field"><span>Analytics retention (days) <small class="faint">(1–3650)</small></span>
                <input class="input" type="number" min="1" max="3650" step="1" name="ar" [(ngModel)]="m.analyticsRetentionDays"
                  [attr.aria-invalid]="outOfRange(m.analyticsRetentionDays, 1, 3650)" [attr.aria-describedby]="outOfRange(m.analyticsRetentionDays, 1, 3650) ? 'set-ar-err' : null" />
                @if (outOfRange(m.analyticsRetentionDays, 1, 3650)) { <small id="set-ar-err" class="err">Enter a whole number from 1 to 3650.</small> }</label>
              <label class="field"><span>Login audit log retention (days) <small class="faint">(1–3650)</small></span>
                <input class="input" type="number" min="1" max="3650" step="1" name="lar" [(ngModel)]="m.loginAuditRetentionDays"
                  [attr.aria-invalid]="outOfRange(m.loginAuditRetentionDays, 1, 3650)" [attr.aria-describedby]="outOfRange(m.loginAuditRetentionDays, 1, 3650) ? 'set-lar-err' : null" />
                @if (outOfRange(m.loginAuditRetentionDays, 1, 3650)) { <small id="set-lar-err" class="err">Enter a whole number from 1 to 3650.</small> }</label>
              <label class="field"><span>Administrative audit retention (days) <small class="faint">(1–3650)</small></span>
                <input class="input" type="number" min="1" max="3650" step="1" name="aar" [(ngModel)]="m.adminAuditRetentionDays"
                  [attr.aria-invalid]="outOfRange(m.adminAuditRetentionDays, 1, 3650)" [attr.aria-describedby]="outOfRange(m.adminAuditRetentionDays, 1, 3650) ? 'set-aar-err' : null" />
                @if (outOfRange(m.adminAuditRetentionDays, 1, 3650)) { <small id="set-aar-err" class="err">Enter a whole number from 1 to 3650.</small> }</label>
            </div>
            <p class="hint">Administrative events (role grants, settings changes, console writes) are kept
              on their own clock, and deliberately far longer than sign-in traffic: they are low-volume and
              are what an incident review actually needs. See the <a routerLink="/audit">Audit log</a>.</p>
            <p class="hint">These retention windows are enforced automatically every 30 minutes. Use <a routerLink="/data-retention">Data retention</a> to clear a specific date range on demand.</p>
            <label class="chk"><input type="checkbox" name="singleSession" [(ngModel)]="m.enforceSingleSessionPerUser" /> Enforce single active session per user (new login closes others)</label>

            <h2>Sign-in security</h2>
            <div class="grid">
              <label class="field"><span>Max failed attempts before lockout <small class="faint">(1–20)</small></span>
                <input class="input" type="number" min="1" max="20" step="1" name="mfa" [(ngModel)]="m.maxFailedLoginAttempts"
                  [attr.aria-invalid]="outOfRange(m.maxFailedLoginAttempts, 1, 20)" [attr.aria-describedby]="outOfRange(m.maxFailedLoginAttempts, 1, 20) ? 'set-mfa-err' : null" />
                @if (outOfRange(m.maxFailedLoginAttempts, 1, 20)) { <small id="set-mfa-err" class="err">Enter a whole number from 1 to 20.</small> }</label>
              <label class="field"><span>Lockout duration (minutes) <small class="faint">(1–1440)</small></span>
                <input class="input" type="number" min="1" max="1440" step="1" name="lm" [(ngModel)]="m.lockoutMinutes"
                  [attr.aria-invalid]="outOfRange(m.lockoutMinutes, 1, 1440)" [attr.aria-describedby]="outOfRange(m.lockoutMinutes, 1, 1440) ? 'set-lm-err' : null" />
                @if (outOfRange(m.lockoutMinutes, 1, 1440)) { <small id="set-lm-err" class="err">Enter a whole number from 1 to 1440.</small> }</label>
              <label class="field"><span>Email OTP validity (minutes) <small class="faint">(1–60)</small></span>
                <input class="input" type="number" min="1" max="60" step="1" name="eo" [(ngModel)]="m.emailOtpMinutes"
                  [attr.aria-invalid]="outOfRange(m.emailOtpMinutes, 1, 60)" [attr.aria-describedby]="outOfRange(m.emailOtpMinutes, 1, 60) ? 'set-eo-err' : null" />
                @if (outOfRange(m.emailOtpMinutes, 1, 60)) { <small id="set-eo-err" class="err">Enter a whole number from 1 to 60.</small> }</label>
              <label class="field"><span>Backup codes generated on enrol <small class="faint">(5–20)</small></span>
                <input class="input" type="number" min="5" max="20" step="1" name="bc" [(ngModel)]="m.backupCodeCount"
                  [attr.aria-invalid]="outOfRange(m.backupCodeCount, 5, 20)" [attr.aria-describedby]="outOfRange(m.backupCodeCount, 5, 20) ? 'set-bc-err' : null" />
                @if (outOfRange(m.backupCodeCount, 5, 20)) { <small id="set-bc-err" class="err">Enter a whole number from 5 to 20.</small> }</label>
            </div>

            <h2>Two-factor fallback</h2>
            <p class="hint">Authenticator (TOTP) 2FA always works. Email/SMS fallback only delivers once real
               email/SMS senders are configured for this service.</p>
            <label class="chk"><input type="checkbox" name="e2fa" [(ngModel)]="m.emailTwoFactorEnabled" /> Allow email code fallback</label>
            <label class="chk"><input type="checkbox" name="s2fa" [(ngModel)]="m.smsTwoFactorEnabled" /> Allow SMS code fallback</label>

            <h2>Passkey sign-in (WebAuthn)</h2>
            <p class="hint">Only exact browser origins listed here can complete a passkey sign-in. Each origin must use HTTPS and belong to the relying-party domain or one of its subdomains. Enter one origin per line. The relying-party ID is <code>{{ m.webAuthnRelyingPartyId }}</code>;
              changing it can make existing passkeys unusable.</p>
            <label class="field"><span>Allowed WebAuthn origins</span>
              <textarea class="input" rows="5" name="webAuthnOrigins" [(ngModel)]="webAuthnOriginsInput"
                placeholder="https://app.example.com"></textarea>
            </label>
            @if (invalidOrigins().length) {
              <p class="hint warn" role="status">Not a bare https origin (no path or trailing slash): <code>{{ invalidOrigins().join(', ') }}</code></p>
            }
            @if (!webAuthnOriginsInput.trim()) {
              <p class="hint warn" role="alert">No passkey origins are configured. Add the exact origin for every app that offers passkey sign-in; an unlisted app's passkey verification will be rejected.</p>
            }
            @if (m.webAuthnOriginsPendingRestart) {
              <p class="hint warn" role="status">Saved WebAuthn origin changes are not active yet. Restart the identity-provider service to apply them.</p>
            }

            <h2>First-run checklist</h2>
            <p class="hint">For a fresh deployment, keep bootstrap secrets in env or Key Vault and manage non-secret runtime settings here after sign-in.</p>
            <ul class="checklist">
              <li>Set the Mongo connection and confirm the database is reachable.</li>
              <li>Provide the JWT signing key and encryption data key outside source control.</li>
              <li>Confirm launcher URLs, token lifetimes, and lockout settings on this screen.</li>
              <li>Configure SMTP or SMS only if you want those fallback channels enabled.</li>
              <li>Verify WebAuthn origins and relying-party domain for passkeys.</li>
            </ul>
          }

          @if (activeTab() === 'storage') {
            <h2>File storage</h2>
            <p class="hint">Where private user files are stored. <strong>Local</strong> keeps them on the server's
               disk (fine for dev; wiped on redeploy of an ephemeral host). <strong>Cloudflare R2</strong>
               stores them in a private, S3-compatible bucket (encrypted at rest). The secret key is stored
               encrypted and is never shown again — leave it blank to keep the current one.</p>
            <div class="grid">
              <label class="field"><span>Provider</span>
                <select class="input" name="storageProvider" [(ngModel)]="m.storageProvider">
                  <option value="Local">Local disk</option>
                  <option value="S3">Cloudflare R2 (S3)</option>
                </select></label>
            </div>
            @if (m.storageProvider === 'S3') {
              <div class="grid">
                <label class="field"><span>Endpoint URL (https://&lt;account-id&gt;.r2.cloudflarestorage.com)</span>
                  <input class="input" type="text" name="s3Url" placeholder="https://….r2.cloudflarestorage.com"
                    [(ngModel)]="m.storageS3ServiceUrl" /></label>
                <label class="field"><span>Bucket name</span>
                  <input class="input" type="text" name="s3Bucket" [(ngModel)]="m.storageS3Bucket" /></label>
                <label class="field"><span>Access Key ID</span>
                  <input class="input" type="text" name="s3KeyId" autocomplete="off"
                    [(ngModel)]="m.storageS3AccessKeyId" /></label>
                <label class="field"><span>Secret Access Key {{ m.storageS3SecretAccessKeySet ? '(already set — leave blank to keep)' : '' }}</span>
                  <input class="input" type="password" name="s3Secret" autocomplete="new-password"
                    placeholder="{{ m.storageS3SecretAccessKeySet ? '••••••••' : 'R2 secret access key' }}"
                    [(ngModel)]="storageS3SecretInput" /></label>
              </div>
            }

            <h2>OAuth &amp; social sign-in</h2>
            <p class="hint">Every OAuth flow — social sign-in and the GitHub connection below — comes back to
               <strong>one</strong> redirect URI. Register exactly this as the authorization callback URL with
               each provider: <code>{{ oauthCallbackUrl() }}</code>. Providers only accept a redirect_uri they
               already know, so reaching this API on a second hostname is what causes
               <em>"The redirect_uri is not associated with this application"</em>. Which site a person returns
               to after signing in is carried in signed state, not registered per app.</p>
            <label class="field"><span>Callback base URL (blank = the host this API was reached on)</span>
              <input class="input" type="url" name="oauthBase" placeholder="https://admin.keshavsingh.in"
                [(ngModel)]="m.oAuthCallbackBaseUrl" /></label>

            <div class="grid">
              <label class="field"><span>GitHub Client ID</span>
                <input class="input" type="text" name="ghClientId" autocomplete="off" [(ngModel)]="m.gitHubOAuthClientId" /></label>
              <label class="field"><span>GitHub Client Secret {{ m.gitHubOAuthClientSecretSet ? '(already set — leave blank to keep)' : '' }}</span>
                <input class="input" type="password" name="ghClientSecret" autocomplete="new-password"
                  placeholder="{{ m.gitHubOAuthClientSecretSet ? '••••••••' : 'Client secret' }}"
                  [(ngModel)]="gitHubOAuthClientSecretInput" /></label>
            </div>
            <label class="chk"><input type="checkbox" name="ghSocial" [(ngModel)]="m.gitHubSocialLoginEnabled" /> Offer "Sign in with GitHub" on the login screen</label>

            <div class="grid">
              <label class="field"><span>LinkedIn Client ID</span>
                <input class="input" type="text" name="liClientId" autocomplete="off" [(ngModel)]="m.linkedInOAuthClientId" /></label>
              <label class="field"><span>LinkedIn Client Secret {{ m.linkedInOAuthClientSecretSet ? '(already set — leave blank to keep)' : '' }}</span>
                <input class="input" type="password" name="liClientSecret" autocomplete="new-password"
                  placeholder="{{ m.linkedInOAuthClientSecretSet ? '••••••••' : 'Client secret' }}"
                  [(ngModel)]="linkedInOAuthClientSecretInput" /></label>
            </div>
            <label class="chk"><input type="checkbox" name="liSocial" [(ngModel)]="m.linkedInSocialLoginEnabled" /> Offer "Sign in with LinkedIn" on the login screen</label>
            <p class="hint">Create the LinkedIn app at
               <a href="https://www.linkedin.com/developers/apps" target="_blank" rel="noopener noreferrer">linkedin.com/developers/apps<span class="sr-only"> (opens in a new tab)</span></a>
               and request the <code>Sign In with LinkedIn using OpenID Connect</code> product — sign-in needs the
               <code>openid profile email</code> scopes. A provider with no Client ID/Secret stays hidden on the
               login screen even when its checkbox is ticked.</p>
            <p class="hint">Social sign-in never creates an account: it signs in an existing user whose email
               matches the provider's <em>verified</em> address, and always still asks for the second factor.</p>

            <h2>Package inventory (GitHub)</h2>
            <p class="hint">Powers the <a routerLink="/packages">Packages</a> screen: a token with
               <code>read:packages</code> (and <code>repo</code> if any workspace repo is private) lets it
               read manifests and published versions straight from GitHub — works the same in production
               as it does locally, no server-side checkout required.</p>
            <label class="field"><span>GitHub token {{ m.gitHubPackagesTokenSet ? '(already set — leave blank to keep)' : '' }}</span>
              <input class="input" type="password" name="ghToken" autocomplete="new-password"
                placeholder="{{ m.gitHubPackagesTokenSet ? '••••••••' : 'ghp_… / github_pat_…' }}"
                [(ngModel)]="gitHubPackagesTokenInput" /></label>
            <p class="hint">Or connect the GitHub OAuth App configured above instead of pasting a token —
               save first, then Connect.</p>
            <button class="btn-secondary" type="button" [disabled]="!m.gitHubOAuthClientId || connectingGitHub()" (click)="connectGitHub()">
              {{ connectingGitHub() ? 'Connecting…' : 'Connect to GitHub' }}
            </button>

            <h3 class="sub">Repositories to scan</h3>
            <p class="hint">Only the repositories ticked here are scanned — the choice is stored server-side, so
               it is made once and survives restarts. Search to add or remove one at any time.</p>
            @if (selectedRepos().length) {
              <div class="chips">
                @for (repo of selectedRepos(); track repo) {
                  <span class="chip">{{ repo }}<button type="button" [attr.aria-label]="'Remove repository ' + repo" (click)="toggleRepo(repo)">×</button></span>
                }
              </div>
            } @else {
              <p class="hint warn">No repositories selected — the Packages screen has nothing to scan.</p>
            }
            <div class="repo-search">
              <label class="sr-only" for="set-repo-q">Search repositories</label>
              <input class="input" id="set-repo-q" type="search" name="repoQuery" placeholder="Search repositories…"
                [(ngModel)]="repoQuery" (ngModelChange)="searchRepos()" />
              <button class="btn-secondary" type="button" [class.btn-spin]="reposLoading()" [disabled]="reposLoading()" (click)="searchRepos()">
                {{ reposLoading() ? 'Loading…' : 'Reload' }}
              </button>
            </div>
            @if (repoResults().length) {
              <p class="hint" aria-live="polite">{{ repoResults().length }} repositories · {{ selectedRepos().length }} selected</p>
              <div class="repo-list" role="group" aria-label="Repositories">
                @for (repo of repoResults(); track repo) {
                  <label class="chk"><input type="checkbox" [checked]="isRepoSelected(repo)" (change)="toggleRepo(repo)" /> {{ repo }}</label>
                }
              </div>
            } @else if (reposFailed()) {
              <p class="hint warn" role="alert">Could not load repositories from GitHub.
                <button type="button" class="btn-link" (click)="searchRepos()">Try again</button></p>
            } @else if (!reposLoading()) {
              <p class="hint">No repositories to show. Save a GitHub token or connect the OAuth App first, then Reload.</p>
            }
          }

          @if (activeTab() === 'integrations') {
            <div class="security-note">
              <strong>Centralized Vault Architecture (Zero Network Secret Exposure)</strong>
              <p>All shared third-party credentials saved here are encrypted with AES-256-GCM using <code>Encryption:DataKey</code> inside <code>AdminDb</code>. Ecosystem APIs (<code>AnimStudio</code>, <code>Social Analytics</code>, <code>Hindu Panchang</code>, <code>Pratiyogita</code>) read their credentials server-side directly from <code>AdminDb</code> and never expose raw keys over HTTP or <code>/api/config</code>.</p>
            </div>

            <div class="int-section">
              <div class="int-head">
                <div>
                  <h2>YouTube Data API v3</h2>
                  <p class="hint">Shared across Social Analytics (channel discovery &amp; metrics), Hindu Panchang (live devotional video feeds), and AnimStudio (live channel overlays).</p>
                </div>
                <span class="status-pill" [class.ok]="m.youTubeApiKeySet">
                  {{ m.youTubeApiKeySet ? 'Configured (' + (m.youTubeApiKeyMasked || '••••') + ')' : 'Not set' }}
                </span>
              </div>
              <div class="grid">
                <label class="field">
                  <span>API Key (leave blank to keep stored value)</span>
                  <input class="input" type="password" name="ytApiKey" autocomplete="new-password"
                    [placeholder]="m.youTubeApiKeySet ? (m.youTubeApiKeyMasked || '••••••••') : 'AIzaSy…'"
                    [(ngModel)]="youTubeApiKeyInput" />
                </label>
              </div>
              @if (m.youTubeApiKeySet) {
                <label class="chk danger-chk"><input type="checkbox" name="clearYtKey" [(ngModel)]="clearYouTubeApiKey" /> Remove stored YouTube API Key on save</label>
              }
            </div>

            <div class="int-section">
              <div class="int-head">
                <div>
                  <h2>Google / YouTube OAuth App</h2>
                  <p class="hint">Shared Client ID &amp; Secret used by AnimStudio (video publishing &amp; Drive handoff) and Social Analytics (creator analytics opt-in). Per-app callback Redirect URIs remain configured in each app.</p>
                </div>
                <span class="status-pill" [class.ok]="m.googleOAuthClientId && m.googleOAuthClientSecretSet">
                  {{ m.googleOAuthClientId && m.googleOAuthClientSecretSet
                    ? 'Configured (' + (m.googleOAuthClientSecretMasked || '••••') + ')'
                    : (m.googleOAuthClientId ? 'Partial (secret missing)' : 'Not set') }}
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
                  <span>Google OAuth Client Secret (leave blank to keep)</span>
                  <input class="input" type="password" name="googleClientSecret" autocomplete="new-password"
                    [placeholder]="m.googleOAuthClientSecretSet ? (m.googleOAuthClientSecretMasked || '••••••••') : 'GOCSPX-…'"
                    [(ngModel)]="googleOAuthClientSecretInput" />
                </label>
              </div>
              @if (m.googleOAuthClientSecretSet) {
                <label class="chk danger-chk"><input type="checkbox" name="clearGoogleSecret" [(ngModel)]="clearGoogleOAuthClientSecret" /> Remove stored Google OAuth Client Secret on save</label>
              }
            </div>

            <div class="int-section">
              <div class="int-head">
                <div>
                  <h2>Google AdSense &amp; Music Catalog</h2>
                  <p class="hint">AdSense Publisher ID applies across Social Analytics, Hindu Panchang, and Pratiyogita (each app keeps its own Ad Slot IDs and placement toggles). Jamendo Client ID powers background music search in AnimStudio.</p>
                </div>
                <span class="status-pill" [class.ok]="!!m.adSenseClientId || m.jamendoClientIdSet">
                  {{ m.adSenseClientId ? m.adSenseClientId : (m.jamendoClientIdSet ? 'Jamendo set' : 'Not set') }}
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
                  <span>Jamendo Client ID {{ m.jamendoClientIdSet ? '(' + (m.jamendoClientIdMasked || 'set') + ')' : '' }}</span>
                  <input class="input" type="password" name="jamendoId" autocomplete="new-password"
                    [placeholder]="m.jamendoClientIdSet ? (m.jamendoClientIdMasked || '••••••••') : 'Jamendo app client_id'"
                    [(ngModel)]="jamendoClientIdInput" />
                </label>
              </div>
              @if (m.jamendoClientIdSet) {
                <label class="chk danger-chk"><input type="checkbox" name="clearJamendo" [(ngModel)]="clearJamendoClientId" /> Remove stored Jamendo Client ID on save</label>
              }
            </div>

            <div class="int-section">
              <div class="int-head">
                <div>
                  <h2>Shared AI Provider Keys</h2>
                  <p class="hint">Hosted AI keys stored encrypted once here and resolved server-side by AnimStudio (or future AI-enabled ecosystem apps). Per-app provider keys in AnimStudio can still override these if set locally.</p>
                </div>
                <span class="status-pill" [class.ok]="countSetAiKeys(m) > 0">{{ countSetAiKeys(m) }} / {{ m.aiProviderKeys.length }} configured</span>
              </div>
              <div class="table-wrap">
                <table class="tbl">
                  <caption class="sr-only">Shared AI provider keys</caption>
                  <thead>
                    <tr>
                      <th scope="col">Provider</th>
                      <th scope="col">Capability</th>
                      <th scope="col">Status</th>
                      <th scope="col">Set new key (write-only)</th>
                      <th scope="col">Clear</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (p of m.aiProviderKeys; track p.providerId) {
                      <tr>
                        <td>
                          <strong>{{ p.label }}</strong>
                          <div class="sub-hint">{{ p.hint }}
                            @if (p.keyUrl) {
                              <a [href]="p.keyUrl" target="_blank" rel="noopener noreferrer">Get key <span aria-hidden="true">↗</span><span class="sr-only">for {{ p.label }} (opens in a new tab)</span></a>
                            }
                          </div>
                        </td>
                        <td><span class="cap-badge">{{ p.capability }}</span></td>
                        <td>
                          <span class="status-pill" [class.ok]="p.keySet">
                            {{ p.keySet ? (p.maskedKey || 'Set') : 'Not set' }}
                          </span>
                        </td>
                        <td>
                          <input class="input" type="password" [name]="'aiKey_' + p.providerId" autocomplete="new-password"
                            [attr.aria-label]="'New API key for ' + p.label"
                            [placeholder]="p.keySet ? (p.maskedKey || '••••••••') : 'Paste API key…'"
                            [ngModel]="aiKeyInputs[p.providerId] || ''"
                            (ngModelChange)="aiKeyInputs[p.providerId] = $event" />
                        </td>
                        <td>
                          @if (p.keySet) {
                            <label class="chk compact-chk">
                              <input type="checkbox" [name]="'clearAi_' + p.providerId"
                                [checked]="clearAiIds.has(p.providerId)"
                                (change)="toggleClearAiKey(p.providerId)" [attr.aria-label]="'Remove stored key for ' + p.label" />
                              <span aria-hidden="true">Remove</span>
                            </label>
                          } @else {
                            <span class="muted-dash" aria-label="Nothing to clear">—</span>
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
            <button class="btn-primary" type="submit" [class.btn-spin]="busy()" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save settings' }}</button>
            @if (f.dirty && !busy()) { <span class="dirty" role="status">Unsaved changes</span> }
            <span class="grow"></span>
            <span class="updated">Last updated {{ m.updatedAt | date: 'medium' }}</span>
          </div>
        </form>
      } @else {
        <div class="card load-fail" role="alert">
          <strong>Settings could not be loaded.</strong>
          <button type="button" class="btn-secondary" (click)="reload()">Try again</button>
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
  readonly tabs: ReadonlyArray<{ id: SettingsTab; label: string }> = [
    { id: 'general', label: 'General & Security' },
    { id: 'storage', label: 'Storage, Auth & GitHub' },
    { id: 'integrations', label: 'Third-Party Integrations' },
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
  readonly message = signal<string | null>(null);
  readonly ok = signal(false);

  ngOnInit(): void {
    const requestedTab = this.route.snapshot.queryParamMap.get('tab');
    if (requestedTab === 'general' || requestedTab === 'storage' || requestedTab === 'integrations') {
      this.activeTab.set(requestedTab);
    }

    this.reload();

    const githubResult = this.route.snapshot.queryParamMap.get('github');
    if (githubResult === 'connected') { this.ok.set(true); this.message.set('Connected to GitHub.'); }
    else if (githubResult === 'error') { this.ok.set(false); this.message.set('Could not connect to GitHub. Check the Client ID/Secret and try again.'); }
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
      error: (err: HttpErrorResponse) => { this.connectingGitHub.set(false); this.fail(err, 'Could not start the GitHub connection.'); },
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
        this.fail(err, 'Could not load settings.');
      },
    });
  }

  save(form?: NgForm): void {
    const m = this.model();
    if (!m) return;
    const bad = NUMBER_RANGES.some(([key, min, max]) => this.outOfRange(m[key], min, max));
    if (bad) {
      this.ok.set(false);
      // The offending field may be on another tab; jump there so its inline message is visible.
      if (this.activeTab() !== 'general') this.setTab('general');
      this.message.set('Some values are out of range. Fix the highlighted fields on General & Security, then save again.');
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
        this.message.set(s.webAuthnOriginsPendingRestart
          ? 'Settings saved. Restart the identity provider for passkey origin changes to take effect.'
          : 'Settings saved.');
      },
      error: (err: HttpErrorResponse) => { this.busy.set(false); this.fail(err, 'Could not save settings.'); },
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
    this.message.set('Config exported.');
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
      if (!current) throw new Error('Settings are not loaded yet.');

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
      this.message.set('Config imported.');
    } catch (err) {
      this.ok.set(false);
      this.message.set(err instanceof Error ? err.message : 'Could not import config.');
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

  private fail(err: HttpErrorResponse, fallback: string): void {
    this.ok.set(false);
    this.message.set(typeof err.error?.error === 'string' ? err.error.error : fallback);
  }
}
