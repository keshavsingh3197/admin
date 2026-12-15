import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { WebsiteContentService } from '../../core/services/website.service';
import { SettingsService } from '../../core/services/settings.service';
import { LocalizationAdminService } from '../../core/services/localization-admin.service';
import { I18nService } from '../../core/services/i18n.service';
import { WebsiteContentView } from '../../core/models/website.models';
import { ApplicationMetrics, WebsiteLinkView } from '../../core/models/settings.models';
import { LocaleView } from '../../core/models/localization.models';
import { ChannelsManagerComponent } from './channels-manager.component';
import { LoadingStateComponent } from '../../shared/loading-state.component';
import { UiMessage, formatDateTime, formatNumber, languageName, msgFromError, msgKey } from '../localization/locale-format';

/**
 * The content behind the public sites: each entry is a JSON payload addressed by site key + content key
 * (portfolio/about, portfolio/experience, blog/announcement…), which the site fetches from the public
 * endpoint once it is published.
 *
 * Unpublished entries are invisible to the sites, so this doubles as a draft: save it, look at it, then
 * publish. Which sites exist is the registry on the Settings page — this page only fills them in.
 */
@Component({
  selector: 'app-website-manage',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, ChannelsManagerComponent, LoadingStateComponent],
  template: `
    <div class="page">
      <header class="head">
        <div class="head-copy">
          <h1 class="page-title">{{ i18n.t('admin.website.title') }}</h1>
          <p class="subtitle">{{ i18n.t('admin.website.subtitle') }}</p>
        </div>
        <div class="ops">
          @if (tab() === 'content') {
            <label class="field site-pick">
              <span>{{ i18n.t('admin.website.site') }}</span>
              <select [ngModel]="site()" (ngModelChange)="selectSite($event)">
                <option value="">{{ i18n.t('admin.website.allSites') }}</option>
                @for (s of sites(); track s.id) { <option [value]="s.key">{{ s.name }} ({{ s.key }})</option> }
                @for (k of extraSiteKeys(); track k) { <option [value]="k">{{ k }}</option> }
              </select>
            </label>
            <button type="button" class="btn-primary" (click)="openNew()">+ {{ i18n.t('admin.website.newContent') }}</button>
          } @else if (tab() === 'applications') {
            <button type="button" class="btn-primary" (click)="newApplication()">+ {{ i18n.t('admin.website.newApplication') }}</button>
          }
        </div>
      </header>

      @if (error(); as err) {
        <div class="banner" role="alert">
          <span class="grow">{{ say(err) }}</span>
          <button type="button" class="icon-btn dismiss" [attr.aria-label]="i18n.t('admin.common.dismissError')" (click)="error.set(null)">×</button>
        </div>
      }
      <p class="sr-only" role="status" aria-live="polite">{{ say(message()) }}</p>

      <div class="tabs" role="tablist" [attr.aria-label]="i18n.t('admin.website.sections')" (keydown)="onTabKey($event)">
        @for (t of tabs; track t.id) {
          <button type="button" role="tab" [id]="'wm-tab-' + t.id" aria-controls="wm-panel"
                  [attr.aria-selected]="tab() === t.id" [attr.tabindex]="tab() === t.id ? 0 : -1"
                  [class.active]="tab() === t.id" (click)="tab.set(t.id)">{{ i18n.t(t.label) }}</button>
        }
      </div>

      <div id="wm-panel" role="tabpanel" [attr.aria-labelledby]="'wm-tab-' + tab()">
      @if (tab() === 'channels') {
        <app-channels-manager />
      } @else if (tab() === 'content') {
      <div class="grid">
        <section class="col list" [attr.aria-label]="i18n.t('admin.website.entries')">
          @if (loading()) {
            <div class="pad">
              <app-loading-state mode="list" [count]="4" [compact]="true" [title]="i18n.t('admin.website.loadingContent')" />
            </div>
          } @else if (contentFailed()) {
            <div class="empty-box" role="alert">
              <span>{{ i18n.t('admin.website.contentFailed') }}</span>
              <button type="button" class="btn-secondary btn-sm" (click)="load()">{{ i18n.t('common.actions.retry') }}</button>
            </div>
          } @else if (!entries().length) {
            <div class="empty-box">
              <strong>{{ i18n.t('admin.website.noContent') }}</strong>
              <span>{{ i18n.t(site() ? 'admin.website.noContentSite' : 'admin.website.noContentHint') }}</span>
              <button type="button" class="btn-secondary btn-sm" (click)="openNew()">+ {{ i18n.t('admin.website.newContent') }}</button>
            </div>
          } @else {
            <ul class="plain">
              @for (c of entries(); track c.id) {
                <li>
                  <button type="button" class="row" [class.on]="c.id === active()?.id"
                          [attr.aria-current]="c.id === active()?.id ? 'true' : null" (click)="open(c)">
                    <span class="row-top">
                      <span class="key">{{ c.siteKey }} / {{ c.contentKey }}</span>
                      <span class="status" [class.ok]="c.isPublished" [class.neutral]="!c.isPublished">{{ i18n.t(c.isPublished ? 'admin.website.published' : 'admin.website.draft') }}</span>
                    </span>
                    <span class="when">
                      <span class="badge neutral">{{ c.locale }}</span>
                      {{ i18n.t('admin.website.versionAt', { version: c.version, time: dt(c.updatedAt) }) }}
                    </span>
                  </button>
                </li>
              }
            </ul>
          }
        </section>

        <section class="col detail" [attr.aria-label]="i18n.t('admin.website.editor')">
          @if (editing()) {
            <form class="form" (ngSubmit)="save()" novalidate [attr.aria-busy]="busy()">
              <h2 class="form-title">{{ isNew() ? i18n.t('admin.website.newEntry') : i18n.t('admin.website.editEntry', { key: draft.siteKey + ' / ' + draft.contentKey }) }}</h2>
              <div class="grid-2">
                <label class="field"><span>{{ i18n.t('admin.website.siteKey') }} <abbr class="req" [title]="i18n.t('common.label.required')">*</abbr></span>
                  <input type="text" class="mono" [(ngModel)]="draft.siteKey" name="siteKey" [readonly]="!isNew()" placeholder="portfolio"
                         required aria-required="true" [attr.aria-invalid]="!!keyError(draft.siteKey)"
                         [attr.aria-describedby]="keyError(draft.siteKey) ? 'wm-site-err' : 'wm-key-help'">
                  @if (keyError(draft.siteKey); as e) { <small id="wm-site-err" class="err">{{ i18n.t(e) }}</small> }
                </label>
                <label class="field"><span>{{ i18n.t('admin.website.contentKey') }} <abbr class="req" [title]="i18n.t('common.label.required')">*</abbr></span>
                  <input type="text" class="mono" [(ngModel)]="draft.contentKey" name="contentKey" [readonly]="!isNew()" placeholder="about"
                         required aria-required="true" [attr.aria-invalid]="!!keyError(draft.contentKey)"
                         [attr.aria-describedby]="keyError(draft.contentKey) ? 'wm-content-err' : 'wm-key-help'">
                  @if (keyError(draft.contentKey); as e) { <small id="wm-content-err" class="err">{{ i18n.t(e) }}</small> }
                </label>
              </div>
              <label class="field"><span>{{ i18n.t('common.label.language') }}</span>
                <select [(ngModel)]="draft.locale" name="locale" [disabled]="!isNew()">
                  <option value="">{{ i18n.t('admin.website.defaultLanguageOption') }}</option>
                  @for (l of locales(); track l.code) {
                    <option [value]="l.code">{{ l.code }} — {{ langName(l.code, l.englishName) }}</option>
                  }
                </select></label>
              <p id="wm-key-help" class="hint">{{ i18n.t('admin.website.keyHelp.before') }} <code>-</code> {{ i18n.t('admin.website.keyHelp.and') }} <code>_</code>{{ i18n.t('admin.website.keyHelp.after') }}</p>

              <label class="field"><span>{{ i18n.t('admin.website.payload') }}</span>
                <textarea class="mono" rows="18" [(ngModel)]="draft.payloadJson" name="payloadJson" spellcheck="false"
                          (ngModelChange)="checkJson($event)" [attr.aria-invalid]="!!jsonError()"
                          [attr.aria-describedby]="jsonError() ? 'wm-json-err' : null"></textarea>
                @if (jsonError()) { <small id="wm-json-err" class="err" aria-live="polite">{{ i18n.t('admin.website.jsonInvalid', { error: jsonError() }) }}</small> }
              </label>

              <div class="row-actions">
                <label class="chk">
                  <input type="checkbox" [(ngModel)]="draft.isPublished" name="isPublished"> {{ i18n.t('admin.website.publishedVisible') }}
                </label>
                <span class="grow"></span>
                <button type="button" class="btn-ghost btn-sm" (click)="format()">{{ i18n.t('admin.website.formatJson') }}</button>
                <button type="button" class="btn-secondary btn-sm" (click)="cancel()">{{ i18n.t('common.actions.cancel') }}</button>
                <button type="submit" class="btn-primary btn-sm" [class.btn-spin]="busy()" [disabled]="busy()">{{ busy() ? i18n.t('admin.common.saving') : i18n.t('common.actions.save') }}</button>
              </div>
              @if (message(); as msg) { <p class="saved" aria-hidden="true">{{ say(msg) }}</p> }

              @if (!isNew() && active(); as c) {
                <div class="meta">
                  <p class="hint">{{ i18n.t('admin.website.readAt') }}
                    <code class="url">{{ publicUrl(c) }}</code>
                    @if (!c.isPublished) { — <strong>{{ i18n.t('admin.website.notWhileDraft') }}</strong> }
                  </p>
                  @if (missingLocalesFor(c).length) {
                    <div class="hint translate">{{ i18n.t('admin.website.notYetIn') }}
                      @for (l of missingLocalesFor(c); track l.code) {
                        <button type="button" class="btn-ghost btn-sm" (click)="translateFrom(c, l.code)"
                                [title]="i18n.t('admin.website.startVersion', { language: langName(l.code, l.englishName) })">
                          + {{ langName(l.code, l.englishName) }}
                        </button>
                      }
                    </div>
                  }
                  <div class="danger-zone">
                    <span class="hint">{{ i18n.t('admin.website.deleteHint') }}</span>
                    <button type="button" class="btn-secondary btn-sm danger-btn" (click)="remove(c)"
                            [attr.aria-label]="i18n.t('admin.website.deleteEntryAria', { key: c.siteKey + '/' + c.contentKey, locale: c.locale })">{{ i18n.t('admin.website.deleteEntry') }}</button>
                  </div>
                </div>
              }
            </form>
          } @else {
            <div class="empty-box">
              <strong>{{ i18n.t('admin.website.noSelection') }}</strong>
              <span>{{ i18n.t('admin.website.noSelectionHint') }}</span>
            </div>
          }
        </section>
      </div>
      } @else {
        <div class="app-layout">
          <section class="col app-list" [attr.aria-label]="i18n.t('admin.website.tab.applications')">
            @if (sitesLoading()) {
              <div class="pad"><app-loading-state mode="list" [count]="4" [compact]="true" [title]="i18n.t('admin.website.loadingApps')" /></div>
            } @else if (sitesFailed()) {
              <div class="empty-box" role="alert">
                <span>{{ i18n.t('admin.website.sitesFailed') }}</span>
                <button type="button" class="btn-secondary btn-sm" (click)="loadSites()">{{ i18n.t('common.actions.retry') }}</button>
              </div>
            } @else if (!sites().length) {
              <div class="empty-box"><strong>{{ i18n.t('admin.website.noApps') }}</strong><span>{{ i18n.t('admin.website.noAppsHint') }}</span></div>
            } @else {
              <ul class="plain">
                @for (app of sites(); track app.id) {
                  <li>
                    <button type="button" class="app-row" [class.on]="selectedApp()?.id === app.id"
                            [attr.aria-current]="selectedApp()?.id === app.id ? 'true' : null" (click)="selectApp(app)">
                      <span class="app-ico" aria-hidden="true">{{ app.icon || '🌐' }}</span>
                      <span class="app-txt"><strong class="truncate">{{ app.name }}</strong><small class="mono">{{ app.key }}</small></span>
                      <span class="status" [class.ok]="app.isEnabled" [class.neutral]="!app.isEnabled">{{ i18n.t(app.isEnabled ? 'admin.common.enabled' : 'admin.common.disabled') }}</span>
                    </button>
                  </li>
                }
              </ul>
            }
          </section>
          <section class="col app-detail" [attr.aria-label]="i18n.t('admin.website.appDetails')">
            <h2 class="form-title">{{ editingAppId ? i18n.t('admin.website.editApp', { name: appDraft.name }) : i18n.t('admin.website.newApplication') }}</h2>
            @if (selectedApp(); as sel) {
              @if (appMetrics(); as metrics) {
                <div class="metric-grid">
                  <a class="metric-tile" [routerLink]="['/users']" [queryParams]="{ app: sel.key }"><span>{{ i18n.t('admin.nav.users') }}</span><strong>{{ num(metrics.userCount) }}</strong></a>
                  <a class="metric-tile" [routerLink]="['/roles']" [queryParams]="{ app: sel.key }"><span>{{ i18n.t('admin.nav.roles') }}</span><strong>{{ num(metrics.roleCount) }}</strong></a>
                  <a class="metric-tile" [routerLink]="['/groups']" [queryParams]="{ app: sel.key }"><span>{{ i18n.t('admin.nav.groups') }}</span><strong>{{ num(metrics.groupCount) }}</strong></a>
                  <!-- Not a link: there is no "every user's sessions for this app" screen, and linking to
                       /profile/sessions (yours alone) was misleading — a plain stat until that page exists. -->
                  <article class="metric-tile static"><span>{{ i18n.t('admin.analytics.activeSessions') }}</span><strong>{{ num(metrics.activeSessionCount) }}</strong></article>
                  <a class="metric-tile" [routerLink]="['/analytics']" [queryParams]="{ app: sel.key }"><span>{{ i18n.t('admin.nav.analytics') }}</span><strong aria-hidden="true">→</strong><span class="sr-only">{{ i18n.t('admin.analytics.openFor', { name: sel.name }) }}</span></a>
                  <a class="metric-tile" [routerLink]="['/health']"><span>{{ i18n.t('admin.nav.health') }}</span><strong aria-hidden="true">→</strong><span class="sr-only">{{ i18n.t('admin.website.openHealth') }}</span></a>
                </div>
              } @else if (metricsFailed()) {
                <div class="banner warn metrics-msg">
                  <span class="grow">{{ i18n.t('admin.website.metricsFailed', { name: sel.name }) }}</span>
                  <button type="button" class="btn-secondary btn-sm" (click)="loadMetrics(sel.key)">{{ i18n.t('common.actions.retry') }}</button>
                </div>
              } @else {
                <div class="metric-grid" aria-hidden="true">
                  @for (i of [1, 2, 3]; track i) { <div class="metric-tile skeleton sk"></div> }
                </div>
              }
            }
            <form class="app-form" (ngSubmit)="saveApplication()" novalidate [attr.aria-busy]="busy()">
              <div class="grid-2">
                <label class="field"><span>{{ i18n.t('admin.website.appKey') }} <abbr class="req" [title]="i18n.t('common.label.required')">*</abbr></span>
                  <input type="text" class="mono" [(ngModel)]="appDraft.key" name="appKey" [readonly]="!!editingAppId" placeholder="portfolio"
                         required aria-required="true" [attr.aria-invalid]="appErr('key')" [attr.aria-describedby]="appErr('key') ? 'wm-ak-err' : null">
                  @if (appErr('key')) { <small id="wm-ak-err" class="err">{{ i18n.t('admin.common.keyRequired') }}</small> }
                </label>
                <label class="field"><span>{{ i18n.t('common.label.name') }} <abbr class="req" [title]="i18n.t('common.label.required')">*</abbr></span>
                  <input type="text" [(ngModel)]="appDraft.name" name="appName" placeholder="Portfolio"
                         required aria-required="true" [attr.aria-invalid]="appErr('name')" [attr.aria-describedby]="appErr('name') ? 'wm-an-err' : null">
                  @if (appErr('name')) { <small id="wm-an-err" class="err">{{ i18n.t('admin.common.nameRequired') }}</small> }
                </label>
              </div>
              <div class="grid-2">
                <label class="field"><span>{{ i18n.t('admin.website.icon') }}</span><input type="text" [(ngModel)]="appDraft.icon" name="appIcon" placeholder="🌐"></label>
                <label class="field"><span>URL <abbr class="req" [title]="i18n.t('common.label.required')">*</abbr></span>
                  <input type="url" [(ngModel)]="appDraft.url" name="appUrl" placeholder="https://example.keshavsingh.in"
                         required aria-required="true" [attr.aria-invalid]="appErr('url')" [attr.aria-describedby]="appErr('url') ? 'wm-au-err' : null">
                  @if (appErr('url')) { <small id="wm-au-err" class="err">{{ i18n.t('admin.common.urlRequired') }}</small> }
                </label>
              </div>
              <label class="field"><span>{{ i18n.t('admin.website.description') }}</span><input type="text" [(ngModel)]="appDraft.description" name="appDesc" [placeholder]="i18n.t('admin.website.descriptionPlaceholder')"></label>
              <div class="grid-2">
                <label class="field"><span>{{ i18n.t('admin.common.sortOrder') }}</span><input type="number" [(ngModel)]="appDraft.sortOrder" name="appSort"></label>
                <fieldset class="checks">
                  <legend class="field-label">{{ i18n.t('admin.website.visibility') }}</legend>
                  <label class="chk"><input type="checkbox" [(ngModel)]="appDraft.isEnabled" name="appEnabled"> {{ i18n.t('admin.common.enabled') }}</label>
                  <label class="chk"><input type="checkbox" [(ngModel)]="appDraft.showInEcosystemBar" name="appBar"> {{ i18n.t('admin.website.showInBar') }}</label>
                </fieldset>
              </div>
              <div class="grid-2">
                <label class="field">
                  <span>{{ i18n.t('admin.website.defaultLanguage') }}</span>
                  <select [(ngModel)]="appDraft.defaultLocale" name="appLocale">
                    @for (code of defaultLocaleCodes(); track code) {
                      <option [value]="code">{{ langName(code, localeName(code)) }} ({{ code }})</option>
                    }
                  </select>
                </label>
                <fieldset class="checks">
                  <legend class="field-label">{{ i18n.t('admin.website.enabledLanguages') }}</legend>
                  @for (code of availableLocaleCodes(); track code) {
                    <label class="chk" [title]="code === appDraft.defaultLocale ? i18n.t('admin.website.defaultAlwaysOn') : ''">
                      <input type="checkbox" [checked]="isLocaleEnabledForApp(code)" (change)="toggleAppLocale(code, $event)">
                      {{ langName(code, localeName(code)) }} ({{ code }})
                    </label>
                  }
                </fieldset>
              </div>
              <fieldset class="checks">
                <legend class="field-label">{{ i18n.t('admin.website.languageSwitching') }}</legend>
                <label class="chk"><input type="checkbox" [(ngModel)]="appDraft.showLanguagePicker" name="appPicker"> {{ i18n.t('admin.website.showPicker') }}</label>
                <label class="chk"><input type="checkbox" [(ngModel)]="appDraft.allowVisitorLanguageSwitch" name="appSwitch"> {{ i18n.t('admin.website.allowSwitch') }}</label>
                <label class="chk"><input type="checkbox" [(ngModel)]="appDraft.forceLocale" name="appForce"> {{ i18n.t('admin.website.forceLocale') }}</label>
              </fieldset>
              <div class="row-actions">
                <button type="submit" class="btn-primary" [class.btn-spin]="busy()" [disabled]="busy()">{{ i18n.t(editingAppId ? 'admin.website.updateApp' : 'admin.website.createApp') }}</button>
                <span class="grow"></span>
                @if (editingAppId) {
                  <button type="button" class="btn-secondary danger-btn" [disabled]="busy()" (click)="deleteApplication()"
                          [attr.aria-label]="i18n.t('admin.website.deleteAppAria', { name: appDraft.name })">{{ i18n.t('common.actions.delete') }}</button>
                }
              </div>
              @if (message(); as msg) { <p class="saved" aria-hidden="true">{{ say(msg) }}</p> }
            </form>
          </section>
        </div>
      }
      </div>
    </div>
  `,
  styles: [`
    .page { padding: var(--space-5); max-width: 1150px; margin: 0 auto; display: grid; gap: var(--space-4); }
    .head { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--space-4); flex-wrap: wrap; }
    .head-copy { display: grid; gap: var(--space-1); }
    .subtitle { margin: 0; }
    .ops { display: flex; gap: var(--space-2); align-items: flex-end; flex-wrap: wrap; }
    .site-pick { min-width: 220px; }
    .dismiss { width: 1.75rem; height: 1.75rem; border-color: transparent; background: transparent; color: inherit; }
    .tabs { display: flex; gap: var(--space-4); border-bottom: 1px solid var(--border); overflow-x: auto; }
    .tabs button { border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--muted); padding: 0.65rem 0.1rem; cursor: pointer; font: inherit; font-weight: 600; white-space: nowrap; }
    .tabs button:hover { color: var(--text); }
    .tabs button.active { color: var(--text-strong); border-color: var(--brand); }
    .grid, .app-layout { display: grid; grid-template-columns: 320px minmax(0, 1fr); gap: var(--space-4); align-items: start; }
    .app-layout { grid-template-columns: 300px minmax(0, 1fr); }
    .col { border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); overflow: hidden; }
    .list { max-height: 76vh; overflow-y: auto; }
    .plain { list-style: none; margin: 0; padding: 0; }
    .row, .app-row { display: flex; width: 100%; text-align: left; background: none; border: 0; border-bottom: 1px solid var(--border); border-left: 3px solid transparent; padding: 0.6rem 0.8rem; cursor: pointer; color: var(--text); font: inherit; }
    .row { flex-direction: column; gap: 0.2rem; }
    .row:hover, .app-row:hover { background: var(--surface-2); }
    .row.on, .app-row.on { background: var(--brand-soft); border-left-color: var(--brand); }
    .row-top { display: flex; justify-content: space-between; gap: var(--space-2); align-items: center; min-width: 0; }
    .key { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .when { display: flex; align-items: center; gap: var(--space-1); color: var(--muted); font-size: var(--text-xs); }
    .empty-box { display: grid; justify-items: center; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; color: var(--muted); }
    .form, .app-detail { padding: var(--space-4); display: grid; gap: var(--space-3); }
    .app-form { display: grid; gap: var(--space-3); border-top: 1px solid var(--border); padding-top: var(--space-4); }
    .form-title { font-size: var(--text-lg); overflow-wrap: anywhere; }
    .hint { margin: 0; }
    .mono { font-family: var(--font-mono); font-size: var(--text-sm); }
    input[readonly] { background: var(--surface-2); color: var(--muted); }
    .req { color: var(--danger); text-decoration: none; }
    .err { display: block; margin-top: var(--space-1); color: var(--danger); font-size: var(--text-sm); }
    [aria-invalid='true'] { border-color: var(--danger); }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); }
    .row-actions { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; }
    .saved { margin: 0; color: var(--success); font-size: var(--text-sm); }
    fieldset.checks { display: flex; gap: var(--space-2) var(--space-4); flex-wrap: wrap; align-items: center; border: 0; margin: 0; padding: 0; min-width: 0; }
    fieldset.checks legend { padding: 0; width: 100%; }
    .meta { display: grid; gap: var(--space-2); border-top: 1px solid var(--border); padding-top: var(--space-3); }
    .url { overflow-wrap: anywhere; }
    .translate { display: flex; align-items: center; gap: var(--space-1); flex-wrap: wrap; }
    .danger-zone { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; padding: var(--space-3); border: 1px solid var(--danger-border); border-radius: var(--radius-md); background: var(--danger-soft); }
    .danger-btn { color: var(--danger); border-color: var(--danger-border); }
    .pad { padding: var(--space-3); }
    .app-row { align-items: center; gap: var(--space-2); padding: 0.7rem; }
    .app-ico { font-size: 1.15rem; width: 1.5rem; text-align: center; }
    .app-txt { display: grid; gap: 0.1rem; flex: 1; min-width: 0; }
    .app-txt small { color: var(--muted); }
    .metric-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--space-2); }
    .metric-tile { display: block; border: 1px solid var(--border); border-radius: var(--radius-md); padding: 0.7rem; color: inherit; text-decoration: none; transition: border-color var(--transition-fast), background var(--transition-fast); }
    a.metric-tile:hover { border-color: var(--brand); background: var(--brand-soft); text-decoration: none; }
    .metric-tile.static { background: var(--surface-2); }
    .metric-tile span { display: block; color: var(--muted); font-size: var(--text-xs); }
    .metric-tile strong { font-size: var(--text-lg); font-variant-numeric: tabular-nums; }
    .sk { height: 3.6rem; border: 0; }
    .metrics-msg { margin: 0; }
    @media (max-width: 900px) {
      .page { padding: var(--space-3); }
      .grid, .app-layout { grid-template-columns: 1fr; }
      .list { max-height: 320px; }
      .metric-grid { grid-template-columns: repeat(2, 1fr); }
    }
    @media (max-width: 560px) {
      .grid-2 { grid-template-columns: 1fr; }
      .ops, .site-pick { width: 100%; }
    }
  `],
})
export class WebsiteManageComponent implements OnInit {
  private api = inject(WebsiteContentService);
  private settings = inject(SettingsService);
  private localization = inject(LocalizationAdminService);
  protected readonly i18n = inject(I18nService);

  /** Registered languages: content is authored one row per language for the same key. */
  locales = signal<LocaleView[]>([]);
  sites = signal<WebsiteLinkView[]>([]);
  tab = signal<'applications' | 'channels' | 'content'>('applications');
  selectedApp = signal<WebsiteLinkView | null>(null);
  appMetrics = signal<ApplicationMetrics | null>(null);
  entries = signal<WebsiteContentView[]>([]);
  active = signal<WebsiteContentView | null>(null);
  site = signal('');
  editing = signal(false);
  isNew = signal(false);
  loading = signal(false);
  busy = signal(false);
  message = signal<UiMessage | null>(null);
  error = signal<UiMessage | null>(null);
  /** Per-request failure flags, so each panel can offer its own retry instead of a blank list. */
  contentFailed = signal(false);
  sitesLoading = signal(false);
  sitesFailed = signal(false);
  metricsFailed = signal(false);
  /** Set by a save attempt; inline required-field errors stay hidden until then. */
  submitted = signal(false);
  appSubmitted = signal(false);
  /** Live JSON parse error for the payload textarea, '' when it parses. */
  jsonError = signal('');

  /** `label` is a translation key, resolved in the template so it follows a language switch. */
  readonly tabs: ReadonlyArray<{ id: 'applications' | 'channels' | 'content'; label: string }> = [
    { id: 'applications', label: 'admin.website.tab.applications' },
    { id: 'channels', label: 'admin.website.tab.channels' },
    { id: 'content', label: 'admin.website.tab.content' },
  ];
  private static readonly KEY_PATTERN = /^[a-z0-9_-]{2,64}$/;

  draft = this.blank();
  editingAppId: string | null = null;
  appDraft = {
    key: '',
    name: '',
    url: '',
    isEnabled: true,
    sortOrder: 0,
    icon: '🌐',
    description: '',
    showInEcosystemBar: true,
    defaultLocale: 'en',
    enabledLocales: ['en', 'hi'] as string[],
    allowVisitorLanguageSwitch: true,
    showLanguagePicker: true,
    forceLocale: false,
  };

  availableLocaleCodes(): string[] {
    const codes = ['en', 'hi'];
    for (const loc of this.locales()) {
      if (loc.isEnabled && !codes.includes(loc.code)) codes.push(loc.code);
    }
    return codes;
  }

  /** Every registered language (enabled or not) a site may default to, en and hi first. */
  defaultLocaleCodes(): string[] {
    const codes = ['en', 'hi'];
    for (const loc of this.locales()) {
      if (!codes.includes(loc.code)) codes.push(loc.code);
    }
    return codes;
  }

  /** The registry's English name for a code — the fallback when `Intl` has no name for it. */
  localeName(code: string): string {
    return this.locales().find(l => l.code === code)?.englishName ?? code;
  }

  /** A language's name in the active UI language ("Hindi" on an English screen, "हिन्दी" on a Hindi one). */
  langName(code: string, fallback?: string): string {
    return languageName(code, this.i18n.locale(), fallback);
  }

  /** A message in the active language: a translation key, or the API's own text as sent. */
  say(m: UiMessage | null): string {
    if (!m) return '';
    return m.text ?? this.i18n.t(m.key ?? '', m.params);
  }

  num(value: number | null | undefined): string {
    return formatNumber(value, this.i18n.locale());
  }

  dt(value: string | Date | null | undefined): string {
    return formatDateTime(value, this.i18n.locale(), 'medium');
  }

  isLocaleEnabledForApp(code: string): boolean {
    return this.appDraft.enabledLocales.includes(code);
  }

  toggleAppLocale(code: string, event?: Event): void {
    const next = new Set(this.appDraft.enabledLocales);
    if (next.has(code)) {
      if (code === this.appDraft.defaultLocale || next.size <= 1) {
        // Refused: put the checkbox back so it doesn't show a state the draft doesn't have.
        if (event?.target instanceof HTMLInputElement) event.target.checked = true;
        return;
      }
      next.delete(code);
    } else {
      next.add(code);
    }
    this.appDraft.enabledLocales = [...next];
  }

  ngOnInit(): void {
    this.loadSites();
    this.localization.listLocales().subscribe({
      // Non-fatal: without the list the editor falls back to the default language server-side.
      next: list => this.locales.set(list),
      error: () => {},
    });
    this.load();
  }

  loadSites(): void {
    this.sitesLoading.set(true);
    this.sitesFailed.set(false);
    this.settings.listWebsites().subscribe({
      next: list => {
        this.sitesLoading.set(false);
        this.sites.set(list);
        if (list.length) this.selectApp(list[0]);
      },
      error: () => { this.sitesLoading.set(false); this.sitesFailed.set(true); },
    });
  }

  loadMetrics(key: string): void {
    this.appMetrics.set(null);
    this.metricsFailed.set(false);
    this.settings.websiteMetrics(key).subscribe({
      // Ignore a late answer for an app the user has already clicked away from.
      next: metrics => { if (this.selectedApp()?.key === key) this.appMetrics.set(metrics); },
      error: () => { if (this.selectedApp()?.key === key) this.metricsFailed.set(true); },
    });
  }

  /** WAI-ARIA tabs pattern: arrows/Home/End move between tabs and move focus with the selection. */
  onTabKey(event: KeyboardEvent): void {
    const ids = this.tabs.map(t => t.id);
    const i = ids.indexOf(this.tab());
    let next = -1;
    if (event.key === 'ArrowRight') next = (i + 1) % ids.length;
    else if (event.key === 'ArrowLeft') next = (i - 1 + ids.length) % ids.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = ids.length - 1;
    if (next < 0) return;
    event.preventDefault();
    this.tab.set(ids[next]);
    document.getElementById('wm-tab-' + ids[next])?.focus();
  }

  /** Inline message key for a new entry's key field; existing keys are read-only and never flagged. */
  keyError(value: string): string {
    if (!this.isNew()) return '';
    const v = value.trim();
    if (!v) return this.submitted() ? 'common.label.required' : '';
    return WebsiteManageComponent.KEY_PATTERN.test(v) ? '' : 'admin.website.err.keyPattern';
  }

  appErr(field: 'key' | 'name' | 'url'): boolean {
    return this.appSubmitted() && !this.appDraft[field].trim();
  }

  checkJson(value: string): void {
    try { JSON.parse(value); this.jsonError.set(''); }
    // The parser's message is the engine's own (English) wording; it is shown as a detail after our text.
    catch (e) { this.jsonError.set(e instanceof Error ? e.message : this.i18n.t('admin.website.err.parse')); }
  }

  /** Sites that have content but aren't in the registry, so their entries stay reachable. */
  extraSiteKeys(): string[] {
    const known = new Set(this.sites().map(s => s.key));
    return [...new Set(this.entries().map(e => e.siteKey))].filter(key => !known.has(key));
  }

  selectSite(key: string): void {
    this.site.set(key);
    this.cancel();
    this.load();
  }

  selectApp(app: WebsiteLinkView): void {
    this.selectedApp.set(app);
    this.editingAppId = app.id;
    const defaultLocale = app.defaultLocale || (app.key === 'panchang' ? 'hi' : 'en');
    const enabled = app.enabledLocales?.length ? [...app.enabledLocales] : ['en', 'hi'];
    if (!enabled.includes(defaultLocale)) enabled.unshift(defaultLocale);
    this.appDraft = {
      key: app.key,
      name: app.name,
      url: app.url,
      isEnabled: app.isEnabled,
      sortOrder: app.sortOrder,
      icon: app.icon ?? '🌐',
      description: app.description ?? '',
      showInEcosystemBar: app.showInEcosystemBar ?? true,
      defaultLocale,
      enabledLocales: enabled,
      allowVisitorLanguageSwitch: app.allowVisitorLanguageSwitch ?? true,
      showLanguagePicker: app.showLanguagePicker ?? true,
      forceLocale: app.forceLocale ?? false,
    };
    this.appSubmitted.set(false);
    this.loadMetrics(app.key);
  }

  newApplication(): void {
    this.selectedApp.set(null);
    this.appMetrics.set(null);
    this.editingAppId = null;
    this.appSubmitted.set(false);
    this.metricsFailed.set(false);
    this.appDraft = {
      key: '',
      name: '',
      url: '',
      isEnabled: true,
      sortOrder: this.sites().length,
      icon: '🌐',
      description: '',
      showInEcosystemBar: true,
      defaultLocale: 'en',
      enabledLocales: ['en', 'hi'],
      allowVisitorLanguageSwitch: true,
      showLanguagePicker: true,
      forceLocale: false,
    };
  }

  saveApplication(): void {
    this.appSubmitted.set(true);
    if (!this.appDraft.key.trim() || !this.appDraft.name.trim() || !this.appDraft.url.trim()) { this.error.set(msgKey('admin.website.err.appRequired')); return; }
    this.busy.set(true);
    const defaultLocale = this.appDraft.defaultLocale || 'en';
    const enabledLocales = this.appDraft.enabledLocales.includes(defaultLocale)
      ? [...this.appDraft.enabledLocales]
      : [defaultLocale, ...this.appDraft.enabledLocales];
    const request = {
      ...this.appDraft,
      key: this.appDraft.key.trim(),
      name: this.appDraft.name.trim(),
      url: this.appDraft.url.trim(),
      icon: this.appDraft.icon.trim() || '🌐',
      description: this.appDraft.description.trim(),
      defaultLocale,
      enabledLocales,
    };
    const operation = this.editingAppId ? this.settings.updateWebsite(this.editingAppId, request) : this.settings.createWebsite(request);
    operation.subscribe({ next: saved => { this.busy.set(false); this.sites.update(items => [...items.filter(item => item.id !== saved.id), saved].sort((a, b) => a.sortOrder - b.sortOrder)); this.selectApp(saved); this.message.set(msgKey('admin.website.msg.appSaved', { name: saved.name })); }, error: (err: HttpErrorResponse) => { this.busy.set(false); this.error.set(msgFromError(err.error?.error, 'admin.website.err.appSave')); } });
  }

  deleteApplication(): void {
    const app = this.selectedApp();
    if (!app || !confirm(this.i18n.t('admin.website.confirm.deleteApp', { name: app.name }))) return;
    this.busy.set(true);
    this.settings.deleteWebsite(app.id).subscribe({ next: () => { this.busy.set(false); this.sites.update(items => items.filter(item => item.id !== app.id)); this.newApplication(); }, error: () => { this.busy.set(false); this.error.set(msgKey('admin.website.err.appDelete')); } });
  }

  load(): void {
    this.loading.set(true);
    this.contentFailed.set(false);
    this.api.list(this.site() || undefined).subscribe({
      next: list => {
        this.entries.set(list);
        this.loading.set(false);
        const open = this.active();
        if (open) this.active.set(list.find(e => e.id === open.id) ?? null);
      },
      error: () => { this.loading.set(false); this.contentFailed.set(true); },
    });
  }

  open(entry: WebsiteContentView): void {
    this.active.set(entry);
    this.isNew.set(false);
    this.editing.set(true);
    this.message.set(null);
    this.submitted.set(false);
    this.jsonError.set('');
    this.draft = {
      siteKey: entry.siteKey,
      contentKey: entry.contentKey,
      locale: entry.locale,
      payloadJson: this.pretty(entry.payloadJson),
      isPublished: entry.isPublished,
    };
  }

  /**
   * Starts a translation of the open entry: same keys, a different language, the current payload as a
   * starting point. Saving creates a second row rather than overwriting the first.
   */
  translateFrom(entry: WebsiteContentView, locale: string): void {
    this.active.set(null);
    this.isNew.set(true);
    this.editing.set(true);
    this.message.set(null);
    this.submitted.set(false);
    this.jsonError.set('');
    this.draft = {
      siteKey: entry.siteKey,
      contentKey: entry.contentKey,
      locale,
      payloadJson: this.pretty(entry.payloadJson),
      isPublished: false,
    };
  }

  /** Languages this key has no row for yet — the ones worth offering a "translate" shortcut. */
  missingLocalesFor(entry: WebsiteContentView): LocaleView[] {
    const present = new Set(
      this.entries()
        .filter(e => e.siteKey === entry.siteKey && e.contentKey === entry.contentKey)
        .map(e => e.locale),
    );
    return this.locales().filter(l => !present.has(l.code));
  }

  openNew(): void {
    this.active.set(null);
    this.isNew.set(true);
    this.editing.set(true);
    this.message.set(null);
    this.submitted.set(false);
    this.jsonError.set('');
    this.draft = { ...this.blank(), siteKey: this.site() };
  }

  cancel(): void {
    this.editing.set(false);
    this.isNew.set(false);
    this.active.set(null);
    this.draft = this.blank();
  }

  format(): void {
    try {
      this.draft.payloadJson = JSON.stringify(JSON.parse(this.draft.payloadJson), null, 2);
      this.message.set(null);
      this.jsonError.set('');
    } catch {
      this.error.set(msgKey('admin.website.err.payloadJson'));
    }
  }

  save(): void {
    this.submitted.set(true);
    if (!this.draft.siteKey.trim() || !this.draft.contentKey.trim()) {
      this.error.set(msgKey('admin.website.err.keysRequired'));
      return;
    }
    if (this.keyError(this.draft.siteKey) || this.keyError(this.draft.contentKey)) return;
    try {
      JSON.parse(this.draft.payloadJson);
    } catch {
      // The API rejects invalid JSON too; catching it here saves a round trip and keeps the draft.
      this.error.set(msgKey('admin.website.err.payloadJson'));
      return;
    }

    this.busy.set(true);
    this.api.upsert({
      siteKey: this.draft.siteKey.trim(),
      contentKey: this.draft.contentKey.trim(),
      // Blank means "the default language" — the API resolves it, so this stays valid if the default
      // changes.
      locale: this.draft.locale || undefined,
      payloadJson: this.draft.payloadJson,
      isPublished: this.draft.isPublished,
    }).subscribe({
      next: saved => {
        this.busy.set(false);
        this.load();
        this.open(saved);
        // After open(), which clears the message for a freshly opened entry.
        this.message.set(msgKey('admin.website.msg.entrySaved', {
          key: `${saved.siteKey}/${saved.contentKey}`, locale: saved.locale, version: saved.version,
        }));
      },
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.error.set(msgFromError(e.error?.error, 'admin.website.err.entrySave'));
      },
    });
  }

  remove(entry: WebsiteContentView): void {
    if (!confirm(this.i18n.t('admin.website.confirm.deleteEntry', { key: `${entry.siteKey}/${entry.contentKey}` }))) return;
    this.api.remove(entry.id).subscribe({
      next: () => { this.cancel(); this.load(); },
      error: () => this.error.set(msgKey('admin.website.err.entryDelete')),
    });
  }

  publicUrl(entry: WebsiteContentView): string {
    return this.api.publicUrl(entry.siteKey, entry.contentKey, entry.locale);
  }

  private pretty(json: string): string {
    try { return JSON.stringify(JSON.parse(json), null, 2); }
    catch { return json; }
  }

  private blank() {
    // Blank locale = the default language; the API resolves it on save.
    return { siteKey: '', contentKey: '', locale: '', payloadJson: '{\n  \n}', isPublished: false };
  }
}
