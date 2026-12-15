import { ChangeDetectionStrategy, Component, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { forkJoin, map, firstValueFrom } from 'rxjs';
import { zipSync, unzipSync } from 'fflate';
import { LocalizationAdminService } from '../../core/services/localization-admin.service';
import { ConfigRegistryService } from '../../core/services/config-registry.service';
import { ConfigService } from '../../core/services/config.service';
import { I18nService } from '../../core/services/i18n.service';
import {
  ExportFormat,
  ImportFormat,
  ImportMode,
  LocaleView,
  LocalizationCoverage,
  TranslationView,
  UpsertLocaleRequest,
} from '../../core/models/localization.models';
import {
  ConfigEntryView,
  ConfigMeta,
  ConfigScope,
  ConfigValueType,
  UpsertConfigEntryRequest,
} from '../../core/models/config-registry.models';
import {
  BrandBarChartComponent,
  BrandBarChartPoint,
  BrandButtonComponent,
  BrandCardComponent,
  BrandPageTitleComponent,
  BrandPaginationComponent,
} from '@keshavsingh3197/web-ui';
import { UiMessage, formatNumber, languageName, msgKey } from './locale-format';

/** Translation keys for the config registry's value types and scopes; unknown values show as sent. */
const VALUE_TYPE_KEYS: Readonly<Record<string, string>> = {
  string: 'admin.config.valueType.string',
  number: 'admin.config.valueType.number',
  bool: 'admin.config.valueType.bool',
  json: 'admin.config.valueType.json',
  url: 'admin.config.valueType.url',
  icon: 'admin.config.valueType.icon',
  color: 'admin.config.valueType.color',
};
const SCOPE_KEYS: Readonly<Record<string, string>> = {
  public: 'admin.config.scopes.public',
  authenticated: 'admin.config.scopes.authenticated',
  internal: 'admin.config.scopes.internal',
};

type Tab = 'locales' | 'translate' | 'io' | 'compare' | 'config';

/** One row of the multi-language comparison matrix: a key, its source text, and each compared locale's value. */
interface CompareRow {
  namespace: string;
  key: string;
  source: string;
  values: Record<string, string>;
}

/** A row in the side-by-side translation editor, with the edit held locally until saved. */
interface EditRow {
  namespace: string;
  key: string;
  source: string;
  value: string;
  original: string;
  needsReview: boolean;
}

/**
 * One screen for everything that used to be hard-coded: the languages the sites are served in, the
 * strings themselves, bulk import/export of those strings, and the runtime config registry (URLs,
 * icons, colours, feature flags, limits).
 *
 * Nothing here needs a redeploy to take effect. Saving a string bumps that locale's bundle version,
 * and every open client picks it up on its next manifest poll.
 */
@Component({
  selector: 'app-localization',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    BrandButtonComponent,
    BrandCardComponent,
    BrandPageTitleComponent,
    BrandPaginationComponent,
    BrandBarChartComponent,
  ],
  template: `
    <div class="page">
      <brand-page-title
        [heading]="i18n.t('admin.i18n.title')"
        [subtitle]="i18n.t('admin.i18n.subtitle')">
        <brand-button variant="ghost" size="sm" (clicked)="reloadAll()" [disabled]="busy()">{{ i18n.t('admin.i18n.reload') }}</brand-button>
        <brand-button variant="secondary" size="sm" (clicked)="refreshServerCaches()" [disabled]="busy()"
                      [title]="i18n.t('admin.i18n.refreshCachesHint')">
          {{ i18n.t('admin.i18n.refreshCaches') }}
        </brand-button>
      </brand-page-title>

      <div class="tabs" role="tablist" [attr.aria-label]="i18n.t('admin.i18n.title')" (keydown)="onTabKey($event)">
        @for (t of tabs(); track t.id) {
          <button type="button" role="tab" [id]="'loc-tab-' + t.id" aria-controls="loc-panel"
                  [attr.aria-selected]="tab() === t.id" [attr.tabindex]="tab() === t.id ? 0 : -1"
                  [class.on]="tab() === t.id" (click)="tab.set(t.id)">{{ t.label }}</button>
        }
      </div>

      @if (error(); as err) {
        <div class="banner" role="alert">
          <span class="grow">{{ say(err) }}</span>
          <button type="button" class="icon-btn dismiss" [attr.aria-label]="i18n.t('admin.common.dismissError')" (click)="error.set(null)">×</button>
        </div>
      }
      <p class="sr-only" role="status" aria-live="polite">{{ say(message()) }}</p>

      <div id="loc-panel" role="tabpanel" [attr.aria-labelledby]="'loc-tab-' + tab()" [attr.aria-busy]="busy()">
      <!-- ============================ Languages ============================ -->
      @if (tab() === 'locales') {
        <section class="panel">
          <div class="panel-head">
            <h2>{{ i18n.t('admin.i18n.tab.locales') }}</h2>
            <button type="button" class="btn primary sm" (click)="newLocale()">+ {{ i18n.t('admin.i18n.addLanguage') }}</button>
          </div>

          <div class="table-scroll">
          <table class="table">
            <thead>
              <tr>
                <th scope="col">{{ i18n.t('admin.i18n.col.code') }}</th><th scope="col">{{ i18n.t('common.label.name') }}</th><th scope="col">{{ i18n.t('admin.i18n.col.native') }}</th><th scope="col">{{ i18n.t('admin.i18n.col.direction') }}</th><th scope="col">{{ i18n.t('admin.i18n.col.fallback') }}</th>
                <th scope="col" class="num">{{ i18n.t('admin.i18n.col.strings') }}</th><th scope="col">{{ i18n.t('admin.i18n.col.state') }}</th><th scope="col"><span class="sr-only">{{ i18n.t('admin.i18n.col.actions') }}</span></th>
              </tr>
            </thead>
            <tbody>
              @for (l of locales(); track l.code) {
                <tr [class.on]="localeDraft?.code === l.code">
                  <td><code>{{ l.code }}</code></td>
                  <td>{{ langName(l.code, l.englishName) }}</td>
                  <td>{{ l.icon }} {{ l.nativeName }}</td>
                  <td>{{ l.direction }}</td>
                  <td>{{ l.fallbackCode || '—' }}</td>
                  <td class="num">{{ num(l.translatedCount) }}</td>
                  <td>
                    @if (l.isDefault) { <span class="tag live">{{ i18n.t('admin.i18n.state.default') }}</span> }
                    @else if (l.isEnabled) { <span class="tag live">{{ i18n.t('admin.i18n.state.enabled') }}</span> }
                    @else { <span class="tag">{{ i18n.t('admin.i18n.state.disabled') }}</span> }
                  </td>
                  <td class="right">
                    <button type="button" class="btn ghost xs" (click)="editLocale(l)" [attr.aria-label]="i18n.t('admin.i18n.editAria', { name: langName(l.code, l.englishName) })">{{ i18n.t('common.actions.edit') }}</button>
                    @if (!l.isDefault) {
                      <button type="button" class="btn danger xs" (click)="removeLocale(l)" [attr.aria-label]="i18n.t('admin.i18n.deleteAria', { name: langName(l.code, l.englishName) })">{{ i18n.t('common.actions.delete') }}</button>
                    }
                  </td>
                </tr>
              }
              @if (!locales().length) {
                <tr><td colspan="8" class="muted pad center">{{ busy() ? i18n.t('common.state.loading') : i18n.t('admin.i18n.noLanguages') }}</td></tr>
              }
            </tbody>
          </table>
          </div>

          @if (localeDraft; as d) {
            <div class="modal-backdrop" (click)="closeLocale()">
              <div class="modal-panel" role="dialog" aria-modal="true" aria-labelledby="loc-dlg-title"
                   (click)="$event.stopPropagation()" (keydown)="trapFocus($event)">
                <form class="form card" (ngSubmit)="saveLocale()" novalidate>
                  <h3 id="loc-dlg-title">{{ isNewLocale ? i18n.t('admin.i18n.addLanguage') : i18n.t('admin.i18n.editTitle', { code: d.code }) }}</h3>
                  <div class="grid-3">
                    <label class="field"><span>{{ i18n.t('admin.i18n.col.code') }} <abbr class="req" [title]="i18n.t('common.label.required')">*</abbr></span>
                      <input class="input" name="code" [(ngModel)]="d.code" [readonly]="!isNewLocale" placeholder="hi" data-autofocus
                             required aria-required="true" [attr.aria-invalid]="draftSubmitted && !d.code.trim()">
                      @if (draftSubmitted && !d.code.trim()) { <small class="err">{{ i18n.t('admin.i18n.err.codeRequired') }}</small> }</label>
                    <label class="field"><span>{{ i18n.t('admin.i18n.nameEnglish') }} <abbr class="req" [title]="i18n.t('common.label.required')">*</abbr></span>
                      <input class="input" name="englishName" [(ngModel)]="d.englishName" placeholder="Hindi"
                             required aria-required="true" [attr.aria-invalid]="draftSubmitted && !d.englishName.trim()">
                      @if (draftSubmitted && !d.englishName.trim()) { <small class="err">{{ i18n.t('admin.common.nameRequired') }}</small> }</label>
                    <label class="field"><span>{{ i18n.t('admin.i18n.nameNative') }}</span>
                      <input class="input" name="nativeName" [(ngModel)]="d.nativeName" placeholder="हिन्दी"></label>
                    <label class="field"><span>{{ i18n.t('admin.i18n.icon') }}</span>
                      <input class="input" name="icon" [(ngModel)]="d.icon" placeholder="🇮🇳"></label>
                    <label class="field"><span>{{ i18n.t('admin.i18n.col.direction') }}</span>
                      <select class="input" name="direction" [(ngModel)]="d.direction">
                        <option value="ltr">{{ i18n.t('admin.i18n.dir.ltr') }}</option><option value="rtl">{{ i18n.t('admin.i18n.dir.rtl') }}</option>
                      </select></label>
                    <label class="field"><span>{{ i18n.t('admin.i18n.fallbackLanguage') }}</span>
                      <select class="input" name="fallbackCode" [(ngModel)]="d.fallbackCode">
                        <option value="">{{ i18n.t('admin.website.defaultLanguageOption') }}</option>
                        @for (l of locales(); track l.code) {
                          @if (l.code !== d.code) { <option [value]="l.code">{{ l.code }} — {{ langName(l.code, l.englishName) }}</option> }
                        }
                      </select></label>
                    <label class="field"><span>{{ i18n.t('admin.common.sortOrder') }}</span>
                      <input class="input" type="number" name="sortOrder" [(ngModel)]="d.sortOrder"></label>
                    <label class="field"><span>{{ i18n.t('admin.i18n.dateFormat') }}</span>
                      <input class="input" name="dateFormat" [(ngModel)]="d.dateFormat" placeholder="dd MMM yyyy"></label>
                    <label class="field"><span>{{ i18n.t('admin.i18n.currency') }}</span>
                      <input class="input" name="currencyCode" [(ngModel)]="d.currencyCode" placeholder="INR"></label>
                  </div>
                  <div class="row-actions">
                    <label class="check"><input type="checkbox" name="isEnabled" [(ngModel)]="d.isEnabled"> {{ i18n.t('admin.i18n.enabledVisible') }}</label>
                    <label class="check"><input type="checkbox" name="isDefault" [(ngModel)]="d.isDefault"> {{ i18n.t('admin.website.defaultLanguage') }}</label>
                    <span class="spacer"></span>
                    <button type="button" class="btn secondary sm" (click)="closeLocale()">{{ i18n.t('common.actions.cancel') }}</button>
                    <button type="submit" class="btn primary sm" [class.btn-spin]="busy()" [disabled]="busy()">{{ i18n.t('common.actions.save') }}</button>
                  </div>
                  <p class="muted small">{{ i18n.t('admin.i18n.fallbackHint') }}</p>
                </form>
              </div>
            </div>
          }

          @if (coverage().length) {
            <brand-card [heading]="i18n.t('admin.i18n.coverage')">
              <brand-bar-chart [points]="coverageChartPoints()"></brand-bar-chart>
              <div class="table-scroll">
              <table class="table compact">
                <thead><tr><th scope="col">{{ i18n.t('common.label.language') }}</th><th scope="col" class="num">{{ i18n.t('admin.i18n.col.keys') }}</th><th scope="col" class="num">{{ i18n.t('admin.i18n.col.translated') }}</th>
                  <th scope="col" class="num">{{ i18n.t('admin.i18n.col.missing') }}</th><th scope="col" class="num">{{ i18n.t('admin.i18n.col.needsReview') }}</th><th scope="col">{{ i18n.t('admin.i18n.col.complete') }}</th></tr></thead>
                <tbody>
                  @for (c of coverage(); track c.locale) {
                    <tr>
                      <td><code>{{ c.locale }}</code></td>
                      <td class="num">{{ num(c.totalKeys) }}</td>
                      <td class="num">{{ num(c.translatedKeys) }}</td>
                      <td class="num" [class.warn]="c.missingKeys > 0">
                        @if (c.missingKeys > 0) {
                          <button type="button" class="link-btn" (click)="viewMissing(c.locale)"
                                  [attr.aria-label]="i18n.t('admin.i18n.showMissingAria', { n: num(c.missingKeys), locale: c.locale })"
                                  [title]="i18n.t('admin.i18n.showMissingHint')">
                            {{ num(c.missingKeys) }}
                          </button>
                        } @else { {{ num(c.missingKeys) }} }
                      </td>
                      <td class="num">{{ num(c.needsReviewKeys) }}</td>
                      <td>
                        <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="percent(c)"
                             [attr.aria-label]="i18n.t('admin.i18n.completeAria', { locale: c.locale })"><span [style.width.%]="percent(c)"></span></div>
                        <small class="muted">{{ pct(percent(c)) }}</small>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
              </div>
            </brand-card>
          }
        </section>
      }

      <!-- ============================ Translations ============================ -->
      @if (tab() === 'translate') {
        <section class="panel">
          <div class="panel-head wrap">
            <h2>{{ i18n.t('admin.i18n.tab.translations') }}</h2>
            <div class="filters">
              <label class="inline"><span>{{ i18n.t('common.label.language') }}</span>
                <select class="input" [ngModel]="editLocaleCode()" (ngModelChange)="selectEditLocale($event)">
                  @for (l of locales(); track l.code) {
                    <option [value]="l.code">{{ l.code }} — {{ langName(l.code, l.englishName) }}</option>
                  }
                </select></label>
              <label class="inline"><span>{{ i18n.t('admin.i18n.namespace') }}</span>
                <select class="input" [ngModel]="namespace()" (ngModelChange)="setNamespace($event)">
                  <option value="">{{ i18n.t('admin.i18n.all') }}</option>
                  @for (ns of namespaces(); track ns) { <option [value]="ns">{{ ns }}</option> }
                </select></label>
              <label class="inline"><span>{{ i18n.t('common.actions.search') }}</span>
                <input class="input" type="search" [ngModel]="search()" (ngModelChange)="setSearch($event)"
                       [placeholder]="i18n.t('admin.i18n.searchPlaceholder')"></label>
              <label class="check">
                <input type="checkbox" [ngModel]="missingOnly()" (ngModelChange)="setMissingOnly($event)">
                {{ i18n.t('admin.i18n.missingOnly') }}
              </label>
            </div>
          </div>

          <p class="muted small">{{ i18n.t('admin.i18n.gridHint.before') }} <strong>{{ editLocaleCode() }}</strong> {{ i18n.t('admin.i18n.gridHint.after') }}</p>

          <div class="table-scroll tall">
          <table class="table sticky-head">
            <thead>
              <tr>
                <th scope="col" class="k">{{ i18n.t('admin.i18n.col.key') }}</th>
                <th scope="col">{{ i18n.t('admin.i18n.sourceText') }}</th>
                <th scope="col">{{ i18n.t('admin.i18n.translation') }}</th>
              </tr>
            </thead>
            <tbody>
              @for (row of rows(); track row.namespace + '.' + row.key; let idx = $index) {
                <tr [class.dirty]="row.value !== row.original">
                  <td class="k"><code>{{ row.namespace }}.{{ row.key }}</code>
                    @if (row.needsReview) { <span class="tag warn-tag">{{ i18n.t('admin.i18n.review') }}</span> }</td>
                  <td class="src">{{ row.source }}</td>
                  <td>
                    <input class="input" [(ngModel)]="row.value"
                           [attr.aria-label]="row.namespace + '.' + row.key"
                           [placeholder]="row.source">
                  </td>
                </tr>
              }
              @if (!rows().length) {
                <tr><td colspan="3" class="muted pad center">{{ busy() ? i18n.t('common.state.loading') : i18n.t('common.state.empty') }}</td></tr>
              }
            </tbody>
          </table>
          </div>

          <div class="row-actions sticky">
            <brand-pagination [skip]="skip()" [take]="take" [total]="total()" [busy]="busy()" (pageChange)="page($event)">
              {{ i18n.t('admin.i18n.pageSummary', { total: num(total()), shown: num(rows().length) }) }} · <span [class.warn]="dirtyCount() > 0">{{ i18n.t('admin.i18n.unsavedCount', { n: num(dirtyCount()) }) }}</span>
            </brand-pagination>
            <brand-button size="sm" (clicked)="saveRows()" [disabled]="busy() || dirtyCount() === 0">
              {{ i18n.t('common.actions.save') }} ({{ num(dirtyCount()) }})
            </brand-button>
          </div>
        </section>
      }

      <!-- ============================ Import / export ============================ -->
      @if (tab() === 'io') {
        <section class="panel">
          <div class="grid-2 wide">
            <brand-card [heading]="i18n.t('common.actions.export')">
              <p class="muted small">{{ i18n.t('admin.i18n.exportHint') }}</p>
              <div class="grid-2">
                <label class="field"><span>{{ i18n.t('common.label.language') }}</span>
                  <select class="input" [(ngModel)]="exportLocale">
                    @for (l of locales(); track l.code) {
                      <option [value]="l.code">{{ l.code }} — {{ langName(l.code, l.englishName) }}</option>
                    }
                  </select></label>
                <label class="field"><span>{{ i18n.t('admin.i18n.exportFormat') }}</span>
                  <select class="input" [(ngModel)]="exportFormat">
                    <option value="json">{{ i18n.t('admin.i18n.format.json') }}</option>
                    <option value="nested">{{ i18n.t('admin.i18n.format.nested') }}</option>
                    <option value="csv">CSV</option>
                    <option value="xlsx">Excel (.xlsx)</option>
                  </select></label>
                <label class="field"><span>{{ i18n.t('admin.i18n.namespace') }}</span>
                  <select class="input" [(ngModel)]="exportNamespace">
                    <option value="">{{ i18n.t('admin.i18n.all') }}</option>
                    @for (ns of namespaces(); track ns) { <option [value]="ns">{{ ns }}</option> }
                  </select></label>
              </div>
              <div class="row-actions">
                <brand-button size="sm" (clicked)="doExport()" [disabled]="busy()">{{ i18n.t('common.actions.download') }}</brand-button>
                <brand-button variant="secondary" size="sm" (clicked)="exportAllLocales()" [disabled]="busy() || !locales().length"
                              [title]="i18n.t('admin.i18n.exportAllHint')">
                  {{ i18n.t('admin.i18n.exportAll') }}
                </brand-button>
              </div>
              <p class="muted small">{{ i18n.t('admin.i18n.exportAllNote') }}</p>
            </brand-card>

            <brand-card [heading]="i18n.t('common.actions.import')">
              <p class="muted small">{{ i18n.t('admin.i18n.importHint') }}</p>
              <div class="grid-2">
                <label class="field"><span>{{ i18n.t('common.label.language') }}</span>
                  <select class="input" [(ngModel)]="importLocale">
                    @for (l of locales(); track l.code) {
                      <option [value]="l.code">{{ l.code }} — {{ langName(l.code, l.englishName) }}</option>
                    }
                  </select></label>
                <label class="field"><span>{{ i18n.t('admin.i18n.importMode') }}</span>
                  <select class="input" [(ngModel)]="importMode">
                    <option value="merge">{{ i18n.t('admin.i18n.mode.merge') }}</option>
                    <option value="replace">{{ i18n.t('admin.i18n.mode.replace') }}</option>
                  </select></label>
                <label class="field"><span>{{ i18n.t('admin.i18n.targetNamespace') }}</span>
                  <input class="input" [(ngModel)]="importNamespace"
                         [placeholder]="i18n.t('admin.i18n.targetNamespacePlaceholder')"></label>
              </div>
              <label class="check">
                <input type="checkbox" [(ngModel)]="importNeedsReview"> {{ i18n.t('admin.i18n.markReview') }}
              </label>

              <label class="field"><span>{{ i18n.t('admin.i18n.uploadFile') }}</span>
                <input #fileInput class="input" type="file" [disabled]="busy()"
                       accept=".json,.csv,.xlsx,.zip,text/csv,application/json,application/zip,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                       (change)="uploadFile($event)"></label>
              <p class="muted small">{{ i18n.t('admin.i18n.uploadHint') }}</p>

              <label class="field"><span>{{ i18n.t('admin.i18n.pasteLabel') }}</span>
                <textarea class="input mono" rows="8" [(ngModel)]="importPayload" spellcheck="false"
                          placeholder='{ "blog.nav.home": "होम" }'></textarea></label>
              <div class="row-actions">
                <label class="inline"><span>{{ i18n.t('admin.i18n.pastedFormat') }}</span>
                  <select class="input" [(ngModel)]="importFormat">
                    <option value="json">JSON</option><option value="csv">CSV</option>
                  </select></label>
                <span class="spacer"></span>
                <button type="button" class="btn primary sm" (click)="doImport()"
                        [disabled]="busy() || !importPayload.trim()">{{ i18n.t('admin.i18n.importPasted') }}</button>
              </div>

              @if (importResult(); as r) {
                <div class="result" role="status">
                  <p>{{ i18n.t('admin.i18n.importSummary', { created: num(r.created), updated: num(r.updated), deleted: num(r.deleted), skipped: num(r.skipped) }) }}</p>
                  @if (r.errors.length) {
                    <details open>
                      <summary>{{ i18n.t('admin.i18n.problems', { n: num(r.errors.length) }) }}</summary>
                      <ul>@for (e of r.errors; track e) { <li>{{ e }}</li> }</ul>
                    </details>
                  }
                </div>
              }
            </brand-card>
          </div>
        </section>
      }

      <!-- ============================ Compare languages ============================ -->
      @if (tab() === 'compare') {
        <section class="panel">
          <brand-card [heading]="i18n.t('admin.i18n.tab.compare')">
            <p class="muted small">{{ i18n.t('admin.i18n.compareHint') }}</p>
            <div class="filters" role="group" [attr.aria-label]="i18n.t('admin.i18n.compareGroup')">
              @for (l of locales(); track l.code) {
                <label class="check">
                  <input type="checkbox" [checked]="compareLocales().includes(l.code)"
                         (change)="toggleCompareLocale(l.code, $any($event.target).checked)">
                  {{ l.code }} — {{ langName(l.code, l.englishName) }}
                </label>
              }
            </div>
            <div class="row-actions">
              <label class="check">
                <input type="checkbox" [ngModel]="compareOnlyDiffs()" (ngModelChange)="compareOnlyDiffs.set($event)">
                {{ i18n.t('admin.i18n.onlyDiffs') }}
              </label>
              <span class="spacer"></span>
              <brand-button size="sm" (clicked)="runCompare()" [disabled]="compareLocales().length < 2 || compareLoading()">
                {{ i18n.t('admin.i18n.compare') }}
              </brand-button>
            </div>
          </brand-card>

          @if (compareLoading()) {
            <p class="muted small pad" role="status">{{ i18n.t('common.state.loading') }}</p>
          } @else if (compareRows().length) {
            <brand-card>
              <div class="table-scroll tall">
              <table class="table compact sticky-head">
                <thead>
                  <tr>
                    <th scope="col">{{ i18n.t('admin.i18n.col.key') }}</th><th scope="col">{{ i18n.t('admin.i18n.sourceText') }}</th>
                    @for (code of compareLocales(); track code) { <th scope="col">{{ code }}</th> }
                  </tr>
                </thead>
                <tbody>
                  @for (row of compareVisibleRows(); track row.namespace + '.' + row.key) {
                    <tr [class.dirty]="hasDifferences(row)">
                      <td class="k"><code>{{ row.namespace }}.{{ row.key }}</code></td>
                      <td class="src">{{ row.source }}</td>
                      @for (code of compareLocales(); track code) {
                        <td>
                          @if (isMissing(row, code)) {
                            <button type="button" class="btn danger xs" (click)="configureMissing(row, code)"
                                    [attr.aria-label]="i18n.t('admin.i18n.missingAria', { locale: code, key: row.namespace + '.' + row.key })">
                              {{ i18n.t('admin.i18n.missingConfigure') }}
                            </button>
                          } @else {
                            <span class="tag live">{{ i18n.t('admin.i18n.configured') }}</span>
                          }
                        </td>
                      }
                    </tr>
                  }
                  @if (!compareVisibleRows().length) {
                    <tr><td [attr.colspan]="2 + compareLocales().length" class="muted pad">
                      {{ i18n.t('admin.i18n.noDiffs') }}
                    </td></tr>
                  }
                </tbody>
              </table>
              </div>
              <p class="muted small" aria-live="polite">
                {{ i18n.t('admin.i18n.keysShown', { shown: num(compareVisibleRows().length), total: num(compareRows().length) }) }}
              </p>
            </brand-card>
          }
        </section>
      }

      <!-- ============================ Configuration ============================ -->
      @if (tab() === 'config') {
        <section class="panel">
          <div class="panel-head wrap">
            <h2>{{ i18n.t('admin.config.title') }}</h2>
            <div class="filters">
              <label class="inline"><span>{{ i18n.t('admin.config.group') }}</span>
                <select class="input" [ngModel]="configGroup()" (ngModelChange)="setConfigGroup($event)">
                  <option value="">{{ i18n.t('admin.i18n.all') }}</option>
                  @for (g of configGroups(); track g) { <option [value]="g">{{ g }}</option> }
                </select></label>
              <label class="inline"><span>{{ i18n.t('common.actions.search') }}</span>
                <input class="input" type="search" [ngModel]="configSearch()" (ngModelChange)="setConfigSearch($event)"
                       [placeholder]="i18n.t('admin.config.searchPlaceholder')"></label>
            </div>
            <div class="ops">
              <button type="button" class="btn ghost sm" (click)="exportConfig()" [disabled]="busy()">{{ i18n.t('common.actions.export') }}</button>
              <button type="button" class="btn primary sm" (click)="newConfigEntry()">+ {{ i18n.t('admin.config.newKey') }}</button>
            </div>
          </div>

          <p class="muted small">
            {{ i18n.t('admin.config.secretHint') }}
            {{ i18n.t('admin.config.allowlistHint') }}
            @if (configMeta(); as m) { {{ i18n.t('admin.config.allowedHosts') }} <code>{{ m.allowedHosts.join(', ') }}</code>. }
          </p>

          <div class="table-scroll">
          <table class="table">
            <thead><tr><th scope="col">{{ i18n.t('admin.i18n.col.key') }}</th><th scope="col">{{ i18n.t('admin.config.type') }}</th><th scope="col">{{ i18n.t('admin.config.value') }}</th><th scope="col">{{ i18n.t('admin.config.scope') }}</th><th scope="col"><span class="sr-only">{{ i18n.t('admin.i18n.col.actions') }}</span></th></tr></thead>
            <tbody>
              @for (e of configEntries(); track e.key) {
                <tr>
                  <td>
                    <code>{{ e.key }}</code>
                    @if (e.localized) { <span class="tag">{{ i18n.t('admin.config.localized') }}</span> }
                    @if (e.description) { <div class="muted small">{{ e.description }}</div> }
                  </td>
                  <td><span class="tag">{{ typeName(e.valueType) }}</span></td>
                  <td class="val">
                    @if (e.isSecret) {
                      <em class="muted">{{ i18n.t(e.isSet ? 'admin.config.setHidden' : 'admin.config.notSet') }}</em>
                    } @else if (e.localized) {
                      <code>{{ e.value || e.defaultValue }}</code>
                      <div class="muted small">→ {{ i18n.t(e.value || e.defaultValue) }}</div>
                    } @else if (e.valueType === 'icon') {
                      <span class="icon-preview">{{ e.value || e.defaultValue }}</span>
                      <code>{{ e.value || e.defaultValue }}</code>
                    } @else if (e.valueType === 'color') {
                      <span class="swatch" aria-hidden="true" [style.background]="e.value || e.defaultValue"></span>
                      <code>{{ e.value || e.defaultValue }}</code>
                    } @else {
                      <code class="clip">{{ e.value || e.defaultValue }}</code>
                    }
                  </td>
                  <td>
                    <span class="tag" [class.live]="e.scope === 'public'">{{ scopeName(e.scope) }}</span>
                    @if (e.isSecret) { <span class="tag warn-tag">{{ i18n.t('admin.config.secret') }}</span> }
                  </td>
                  <td class="right">
                    <button type="button" class="btn ghost xs" (click)="editConfigEntry(e)" [attr.aria-label]="i18n.t('admin.config.editAria', { key: e.key })">{{ i18n.t('common.actions.edit') }}</button>
                    @if (!e.isSystem) {
                      <button type="button" class="btn danger xs" (click)="removeConfigEntry(e)" [attr.aria-label]="i18n.t('admin.config.deleteAria', { key: e.key })">{{ i18n.t('common.actions.delete') }}</button>
                    }
                  </td>
                </tr>
              }
              @if (configFailed()) {
                <tr><td colspan="5" class="muted pad center" role="alert">{{ i18n.t('common.state.error') }}
                  <button type="button" class="btn ghost xs" (click)="loadConfig()">{{ i18n.t('common.actions.retry') }}</button></td></tr>
              } @else if (!configEntries().length && !busy()) {
                <tr><td colspan="5" class="muted pad center">{{ i18n.t('common.state.empty') }}</td></tr>
              }
            </tbody>
          </table>
          </div>

          @if (configDraft; as d) {
            <div class="modal-backdrop" (click)="closeConfig()">
              <div class="modal-panel" role="dialog" aria-modal="true" aria-labelledby="cfg-dlg-title"
                   (click)="$event.stopPropagation()" (keydown)="trapFocus($event)">
                <form class="form card" (ngSubmit)="saveConfigEntry()" novalidate>
                  <h3 id="cfg-dlg-title">{{ isNewConfig ? i18n.t('admin.config.newTitle') : i18n.t('admin.config.editTitle', { key: d.key }) }}</h3>
                  <div class="grid-3">
                    <label class="field"><span>{{ i18n.t('admin.i18n.col.key') }} <abbr class="req" [title]="i18n.t('common.label.required')">*</abbr></span>
                      <input class="input mono" name="key" [(ngModel)]="d.key" [readonly]="!isNewConfig" data-autofocus
                             placeholder="ui.icon.home" required aria-required="true" [attr.aria-invalid]="draftSubmitted && !d.key.trim()">
                      @if (draftSubmitted && !d.key.trim()) { <small class="err">{{ i18n.t('admin.common.keyRequired') }}</small> }</label>
                    <label class="field"><span>{{ i18n.t('admin.config.group') }}</span>
                      <input class="input" name="group" [(ngModel)]="d.group" placeholder="icons"></label>
                    <label class="field"><span>{{ i18n.t('admin.config.type') }}</span>
                      <select class="input" name="valueType" [(ngModel)]="d.valueType" [disabled]="configIsSystem">
                        @for (t of valueTypes(); track t) { <option [value]="t">{{ typeName(t) }}</option> }
                      </select></label>
                    <label class="field"><span>{{ i18n.t('admin.config.scope') }}</span>
                      <select class="input" name="scope" [(ngModel)]="d.scope" [disabled]="configIsSystem">
                        @for (s of scopes(); track s) { <option [value]="s">{{ scopeName(s) }}</option> }
                      </select></label>
                    <label class="field"><span>{{ i18n.t('admin.config.defaultValue') }}</span>
                      <input class="input" name="defaultValue" [(ngModel)]="d.defaultValue"></label>
                  </div>
                  <label class="field"><span>{{ i18n.t('admin.config.value') }} @if (configIsSecret) { <em>{{ i18n.t('admin.config.writeOnly') }}</em> }</span>
                    <textarea class="input mono" rows="3" name="value" [(ngModel)]="d.value" spellcheck="false"
                              [placeholder]="configIsSecret ? i18n.t('admin.config.keepSecret') : ''"></textarea></label>
                  <label class="field"><span>{{ i18n.t('admin.website.description') }}</span>
                    <input class="input" name="description" [(ngModel)]="d.description"></label>
                  <div class="row-actions">
                    <label class="check">
                      <input type="checkbox" name="localized" [(ngModel)]="d.localized" [disabled]="configIsSecret">
                      {{ i18n.t('admin.config.isTranslationKey') }}
                    </label>
                    <label class="check">
                      <input type="checkbox" name="isSecret" [(ngModel)]="d.isSecret" [disabled]="configIsSystem">
                      {{ i18n.t('admin.config.isSecret') }}
                    </label>
                    <span class="spacer"></span>
                    <button type="button" class="btn secondary sm" (click)="closeConfig()">{{ i18n.t('common.actions.cancel') }}</button>
                    <button type="submit" class="btn primary sm" [class.btn-spin]="busy()" [disabled]="busy()">{{ i18n.t('common.actions.save') }}</button>
                  </div>
                  @if (configIsSystem) {
                    <p class="muted small">{{ i18n.t('admin.config.systemHint') }}</p>
                  }
                </form>
              </div>
            </div>
          }
        </section>
      }

      </div>
      @if (message(); as msg) { <p class="message" aria-hidden="true">{{ say(msg) }}</p> }
    </div>
  `,
  styles: [`
    .page { padding: var(--space-5); max-width: 1250px; margin: 0 auto; }
    h2 { font-size: var(--text-md); }
    h3 { margin: 0 0 var(--space-3); font-size: var(--text-md); }
    .ops { display: flex; gap: var(--space-2); align-items: flex-end; flex-wrap: wrap; }
    .tabs { display: flex; gap: var(--space-1); margin: var(--space-4) 0 0; border-bottom: 1px solid var(--border); overflow-x: auto; }
    .tabs button { background: none; border: none; border-bottom: 2px solid transparent; color: var(--muted);
      padding: 0.55rem 0.85rem; cursor: pointer; font: inherit; white-space: nowrap; }
    .tabs button:hover { color: var(--text); }
    .tabs button.on { color: var(--text-strong); border-bottom-color: var(--brand); font-weight: 600; }
    .banner { margin-top: var(--space-3); }
    .dismiss { width: 1.75rem; height: 1.75rem; border-color: transparent; background: transparent; color: inherit; }
    .panel { margin-top: var(--space-4); padding: 0; border: 0; box-shadow: none; background: none; }
    .panel-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); margin-bottom: var(--space-3); }
    .panel-head.wrap { flex-wrap: wrap; align-items: flex-end; }
    .filters { display: flex; gap: var(--space-3); flex-wrap: wrap; align-items: flex-end; }
    .inline { display: flex; flex-direction: column; gap: 0.15rem; font-size: var(--text-xs); font-weight: 600; color: var(--muted); }
    .card { border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); padding: var(--space-4); margin-top: var(--space-4); }
    .form.card { border-color: var(--brand-border); }
    .table-scroll { border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); }
    .table-scroll.tall { max-height: 70vh; overflow-y: auto; }
    .table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
    .table th, .table td { text-align: left; padding: 0.55rem 0.7rem; border-bottom: 1px solid var(--border); vertical-align: top; }
    .table th { font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); background: var(--surface-2); white-space: nowrap; }
    .sticky-head th { position: sticky; top: 0; z-index: 1; }
    .table tbody tr:last-child td { border-bottom: 0; }
    .table tbody tr:hover td { background: var(--surface-2); }
    .table.compact td, .table.compact th { padding: 0.4rem 0.6rem; }
    .table tr.on td { background: var(--brand-soft); }
    .table tr.dirty td { background: color-mix(in srgb, var(--brand) 7%, var(--surface)); }
    .table .num, .table .right { text-align: right; font-variant-numeric: tabular-nums; }
    .right { white-space: nowrap; }
    .table .center { text-align: center; }
    .k { width: 26%; }
    .src { color: var(--muted); width: 32%; }
    .val { max-width: 34ch; }
    .clip { display: inline-block; max-width: 34ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: bottom; }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: var(--space-3); }
    .grid-2.wide { grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr)); gap: var(--space-4); }
    .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: var(--space-3); }
    .field { display: flex; flex-direction: column; gap: 0.2rem; font-size: var(--text-sm); font-weight: 600; color: var(--muted); }
    .req { color: var(--danger); text-decoration: none; }
    .err { color: var(--danger); font-weight: 400; }
    .input[aria-invalid='true'] { border-color: var(--danger); }
    .check { display: inline-flex; align-items: center; gap: 0.35rem; font-size: var(--text-sm); }
    .row-actions { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; margin-top: var(--space-3); }
    .row-actions.sticky { position: sticky; bottom: 0; z-index: 2; background: var(--bg); padding: var(--space-2) 0; border-top: 1px solid var(--border); }
    .spacer { flex: 1; }
    .btn { display: inline-flex; align-items: center; gap: 0.3rem; border: 1px solid transparent; border-radius: var(--radius-sm);
      padding: 0.45rem 0.8rem; font: inherit; font-size: var(--text-sm); font-weight: 550; cursor: pointer; }
    .btn.sm { padding: 0.35rem 0.7rem; }
    .btn.xs { padding: 0.15rem 0.5rem; font-size: var(--text-xs); }
    .btn.primary { background: var(--brand); color: var(--brand-text); }
    .btn.primary:hover:not(:disabled) { background: var(--brand-strong); }
    .btn.secondary { background: var(--surface); color: var(--text); border-color: var(--border-strong); }
    .btn.ghost { background: transparent; color: var(--text); border-color: var(--border); }
    .btn.danger { background: transparent; color: var(--danger); border-color: var(--danger-border); }
    .btn.ghost:hover:not(:disabled), .btn.secondary:hover:not(:disabled) { background: var(--surface-2); }
    .btn.danger:hover:not(:disabled) { background: var(--danger-soft); }
    .modal-backdrop { position: fixed; inset: 0; background: var(--overlay); display: flex;
      align-items: flex-start; justify-content: center; padding: 6vh var(--space-4); overflow-y: auto; z-index: 200; }
    .modal-panel { width: 100%; max-width: 640px; }
    .modal-panel .form.card { margin-top: 0; box-shadow: var(--shadow-lg); }
    .muted { color: var(--muted); }
    .small { font-size: var(--text-xs); }
    .pad { padding: var(--space-4); }
    .warn { color: var(--warning); font-weight: 600; }
    .tag { font-size: var(--text-xs); background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--radius-pill);
      padding: 0.05rem 0.45rem; color: var(--muted); white-space: nowrap; }
    .tag.live { color: var(--success); background: var(--success-soft); border-color: var(--success-border); }
    .tag.warn-tag { color: var(--warning); background: var(--warning-soft); border-color: var(--warning-border); }
    .link-btn { background: none; border: none; padding: 0; margin: 0; font: inherit; color: inherit; text-decoration: underline; cursor: pointer; }
    .bar { height: 6px; background: var(--surface-3); border-radius: var(--radius-pill); overflow: hidden; min-width: 80px; }
    .bar span { display: block; height: 100%; background: var(--brand); }
    .swatch { display: inline-block; width: 14px; height: 14px; border-radius: 4px; border: 1px solid var(--border); vertical-align: -2px; margin-right: 0.35rem; }
    .icon-preview { font-size: 1.05rem; margin-right: 0.35rem; }
    .mono { font-family: var(--font-mono); }
    .result { margin-top: var(--space-3); font-size: var(--text-sm); }
    .result ul { margin: 0.3rem 0 0; padding-left: 1.1rem; color: var(--warning); }
    .message { margin-top: var(--space-3); color: var(--success); font-size: var(--text-sm); }
    @media (max-width: 760px) {
      .page { padding: var(--space-3); }
      .k, .src { width: auto; }
      .panel-head { flex-wrap: wrap; }
      .filters > * { flex: 1 1 140px; }
    }
  `],
})
export class LocalizationComponent implements OnInit {
  private api = inject(LocalizationAdminService);
  private configApi = inject(ConfigRegistryService);
  private centralConfig = inject(ConfigService);
  protected readonly i18n = inject(I18nService);

  readonly tab = signal<Tab>('locales');
  /** Tab labels — computed so they follow a language switch (the i18n service reloads in place). */
  readonly tabs = computed<ReadonlyArray<{ id: Tab; label: string }>>(() => [
    { id: 'locales', label: this.i18n.t('admin.i18n.tab.locales') },
    { id: 'translate', label: this.i18n.t('admin.i18n.tab.translations') },
    { id: 'io', label: this.i18n.t('admin.i18n.tab.importExport') },
    { id: 'compare', label: this.i18n.t('admin.i18n.tab.compare') },
    { id: 'config', label: this.i18n.t('admin.i18n.tab.config') },
  ]);
  readonly configFailed = signal(false);
  /** Set by a dialog's save attempt, so required-field messages stay hidden on a fresh form. */
  draftSubmitted = false;
  /** Where focus was before a dialog opened; restored when it closes. */
  private returnFocus: HTMLElement | null = null;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  readonly busy = signal(false);
  readonly message = signal<UiMessage | null>(null);
  readonly error = signal<UiMessage | null>(null);

  // ---- Languages ----
  readonly locales = signal<LocaleView[]>([]);
  readonly coverage = signal<LocalizationCoverage[]>([]);
  /**
   * Open editors are plain fields, not signals: `ngModel` mutates the draft object in place, and a
   * signal holding that object would not notify on a property change — the checkbox-driven parts of
   * the form (`configIsSecret`, the disabled states) would go stale. Plain fields re-render on the
   * same event that changed them.
   */
  localeDraft: UpsertLocaleRequest | null = null;
  isNewLocale = false;

  // ---- Translation editor ----
  readonly namespaces = signal<string[]>([]);
  readonly editLocaleCode = signal('');
  readonly namespace = signal('');
  readonly search = signal('');
  readonly missingOnly = signal(false);
  readonly rows = signal<EditRow[]>([]);
  readonly total = signal(0);
  readonly skip = signal(0);
  /**
   * Page size comes from the config registry, so it is tunable without a rebuild. A getter, not a
   * field: the central config may still be in flight when this component is constructed.
   */
  get take(): number {
    return this.centralConfig.num('ui.pagesize.default', 25) * 4;
  }
  /**
   * A method, not a `computed`: `ngModel` mutates each row object in place, which does not notify the
   * `rows` signal (the array reference is unchanged). Evaluating it during change detection — which
   * the edit itself triggers — keeps the counter and the dirty-row highlight honest.
   */
  dirtyCount(): number {
    return this.rows().filter((r) => r.value !== r.original).length;
  }

  // ---- Import / export ----
  exportLocale = '';
  exportFormat: ExportFormat = 'json';
  exportNamespace = '';
  importLocale = '';
  importFormat: ImportFormat = 'json';
  importMode: ImportMode = 'merge';
  importNamespace = '';
  importNeedsReview = false;
  importPayload = '';
  readonly importResult = signal<{
    created: number; updated: number; deleted: number; skipped: number; errors: string[];
  } | null>(null);

  // ---- Compare languages ----
  readonly compareLocales = signal<string[]>([]);
  readonly compareRows = signal<CompareRow[]>([]);
  readonly compareOnlyDiffs = signal(false);
  readonly compareLoading = signal(false);
  readonly compareVisibleRows = computed(() => {
    const rows = this.compareRows();
    return this.compareOnlyDiffs() ? rows.filter((r) => this.hasDifferences(r)) : rows;
  });

  /** Coverage-% per language, for the bar chart above the coverage table. */
  readonly coverageChartPoints = computed<BrandBarChartPoint[]>(() =>
    this.coverage().map((c) => ({ label: c.locale, value: this.percent(c) })),
  );

  // ---- Config registry ----
  readonly configEntries = signal<ConfigEntryView[]>([]);
  readonly configGroups = signal<string[]>([]);
  readonly configMeta = signal<ConfigMeta | null>(null);
  readonly configGroup = signal('');
  readonly configSearch = signal('');
  configDraft: UpsertConfigEntryRequest | null = null;
  isNewConfig = false;
  configIsSystem = false;
  get configIsSecret(): boolean {
    return this.configDraft?.isSecret === true;
  }
  readonly valueTypes = computed<ConfigValueType[]>(
    () => this.configMeta()?.valueTypes ?? ['string', 'number', 'bool', 'json', 'url', 'icon', 'color'],
  );
  readonly scopes = computed<ConfigScope[]>(
    () => this.configMeta()?.scopes ?? ['public', 'authenticated', 'internal'],
  );

  ngOnInit(): void {
    this.reloadAll();
  }

  /** A message in the active language: a translation key, or the API's own text as sent. */
  say(m: UiMessage | null): string {
    if (!m) return '';
    return m.text ?? this.i18n.t(m.key ?? '', m.params);
  }

  num(value: number | null | undefined): string {
    return formatNumber(value, this.i18n.locale());
  }

  /** A 0–100 completion figure as a percentage in the active language. */
  pct(value: number): string {
    return formatNumber(value / 100, this.i18n.locale(), { style: 'percent' });
  }

  /** A language's name in the active UI language, falling back to the registry's English name. */
  langName(code: string, fallback?: string): string {
    return languageName(code, this.i18n.locale(), fallback);
  }

  typeName(type: string): string {
    const key = VALUE_TYPE_KEYS[type];
    return key ? this.i18n.t(key) : type;
  }

  scopeName(scope: string): string {
    const key = SCOPE_KEYS[scope];
    return key ? this.i18n.t(key) : scope;
  }

  /** Closes whichever editor popup is open — matches the click-outside-the-panel behaviour. */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.localeDraft) this.closeLocale();
    if (this.configDraft) this.closeConfig();
  }

  /** WAI-ARIA tabs pattern: arrows/Home/End move between tabs and move focus with the selection. */
  onTabKey(event: KeyboardEvent): void {
    const ids = this.tabs().map((t) => t.id);
    const i = ids.indexOf(this.tab());
    let next = -1;
    if (event.key === 'ArrowRight') next = (i + 1) % ids.length;
    else if (event.key === 'ArrowLeft') next = (i - 1 + ids.length) % ids.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = ids.length - 1;
    if (next < 0) return;
    event.preventDefault();
    this.tab.set(ids[next]);
    document.getElementById('loc-tab-' + ids[next])?.focus();
  }

  /** Remembers the opener and moves focus into the dialog once it has rendered. */
  private openDialog(): void {
    this.draftSubmitted = false;
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setTimeout(() => (document.querySelector('.modal-panel [data-autofocus]') as HTMLElement | null)?.focus());
  }

  private restoreFocus(): void {
    const el = this.returnFocus;
    this.returnFocus = null;
    if (el?.isConnected) setTimeout(() => el.focus());
  }

  closeLocale(): void {
    this.localeDraft = null;
    this.restoreFocus();
  }

  closeConfig(): void {
    this.configDraft = null;
    this.restoreFocus();
  }

  /** Keeps Tab / Shift+Tab inside the open dialog (aria-modal promises the rest of the page is inert). */
  trapFocus(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const panel = event.currentTarget as HTMLElement;
    const items = Array.from(panel.querySelectorAll<HTMLElement>(
      'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])',
    ));
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  /** Unsaved grid edits are lost when the page, filter or language changes — ask before discarding them. */
  private confirmDiscard(): boolean {
    const n = this.dirtyCount();
    return n === 0 || confirm(this.i18n.t('admin.i18n.confirm.discard', { n }));
  }

  reloadAll(): void {
    this.loadLocales();
    this.loadNamespaces();
    this.loadCoverage();
    this.loadConfig();
    this.configApi.meta().subscribe({ next: (m) => this.configMeta.set(m), error: () => {} });
    this.configApi.groups().subscribe({ next: (g) => this.configGroups.set(g), error: () => {} });
  }

  /** Re-reads languages, strings and configuration from the database on the server. */
  refreshServerCaches(): void {
    this.busy.set(true);
    this.api.refresh().subscribe({
      next: () => {
        this.configApi.refresh().subscribe({
          next: () => {
            // Pick the new values up in this tab too.
            this.centralConfig.refresh();
            this.i18n.reload();
            this.busy.set(false);
            this.note(msgKey('admin.i18n.msg.cachesRefreshed'));
            this.reloadAll();
          },
          error: (e) => this.fail(e),
        });
      },
      error: (e) => this.fail(e),
    });
  }

  // ---------------------------------------------------------------- Languages

  private loadLocales(): void {
    this.busy.set(true);
    this.api.listLocales().subscribe({
      next: (list) => {
        this.locales.set(list);
        this.busy.set(false);
        if (!this.editLocaleCode()) {
          // Default to the first non-default language: that is the one needing translation.
          const target = list.find((l) => !l.isDefault) ?? list[0];
          if (target) {
            this.editLocaleCode.set(target.code);
            this.exportLocale = target.code;
            this.importLocale = target.code;
            this.loadRows();
          }
        }
      },
      error: (e) => this.fail(e),
    });
  }

  private loadCoverage(): void {
    this.api.coverage().subscribe({ next: (c) => this.coverage.set(c), error: () => {} });
  }

  percent(c: LocalizationCoverage): number {
    if (c.totalKeys === 0) return 100;
    return Math.round((c.translatedKeys / c.totalKeys) * 100);
  }

  newLocale(): void {
    this.isNewLocale = true;
    this.localeDraft = ({
      code: '', englishName: '', nativeName: '', direction: 'ltr', icon: '',
      isDefault: false, isEnabled: true, fallbackCode: '', sortOrder: this.locales().length,
      dateFormat: 'dd MMM yyyy', numberFormat: '1.0-2', currencyCode: 'INR',
    });
    this.openDialog();
  }

  editLocale(l: LocaleView): void {
    this.isNewLocale = false;
    this.localeDraft = ({
      code: l.code, englishName: l.englishName, nativeName: l.nativeName, direction: l.direction,
      icon: l.icon, isDefault: l.isDefault, isEnabled: l.isEnabled, fallbackCode: l.fallbackCode,
      sortOrder: l.sortOrder, dateFormat: l.dateFormat, numberFormat: l.numberFormat,
      currencyCode: l.currencyCode,
    });
    this.openDialog();
  }

  saveLocale(): void {
    const draft = this.localeDraft;
    if (!draft) return;
    this.draftSubmitted = true;
    if (!draft.code.trim() || !draft.englishName.trim()) return;
    this.busy.set(true);
    this.api.upsertLocale(draft).subscribe({
      next: () => {
        this.busy.set(false);
        this.closeLocale();
        this.note(msgKey('admin.i18n.msg.languageSaved', { code: draft.code }));
        this.loadLocales();
        this.loadCoverage();
      },
      error: (e) => this.fail(e),
    });
  }

  removeLocale(l: LocaleView): void {
    if (!confirm(this.i18n.t('admin.i18n.confirm.deleteLanguage', { name: this.langName(l.code, l.englishName), code: l.code }))) return;
    this.busy.set(true);
    this.api.deleteLocale(l.code).subscribe({
      next: () => {
        this.busy.set(false);
        this.note(msgKey('admin.i18n.msg.languageDeleted', { code: l.code }));
        if (this.editLocaleCode() === l.code) this.editLocaleCode.set('');
        this.loadLocales();
        this.loadCoverage();
      },
      error: (e) => this.fail(e),
    });
  }

  // ---------------------------------------------------------------- Translations

  private loadNamespaces(): void {
    this.api.listNamespaces().subscribe({ next: (ns) => this.namespaces.set(ns), error: () => {} });
  }

  selectEditLocale(code: string): void {
    if (code !== this.editLocaleCode() && !this.confirmDiscard()) {
      // Re-emit the current value so the <select> snaps back to the language still being edited.
      const current = this.editLocaleCode();
      this.editLocaleCode.set('');
      setTimeout(() => this.editLocaleCode.set(current));
      return;
    }
    this.editLocaleCode.set(code);
    this.skip.set(0);
    this.loadRows();
  }

  setNamespace(ns: string): void {
    if (!this.confirmDiscard()) {
      const current = this.namespace();
      this.namespace.set('\u0000');
      setTimeout(() => this.namespace.set(current));
      return;
    }
    this.namespace.set(ns);
    this.skip.set(0);
    this.loadRows();
  }

  /** Debounced: one request once typing pauses, rather than one per keystroke. */
  setSearch(value: string): void {
    this.search.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      if (!this.confirmDiscard()) return;
      this.skip.set(0);
      this.loadRows();
    }, 300);
  }

  setMissingOnly(value: boolean): void {
    if (!this.confirmDiscard()) {
      // Flip the signal to the clicked value and back, so ngModel re-syncs the checkbox to the kept state.
      this.missingOnly.set(value);
      setTimeout(() => this.missingOnly.set(!value));
      return;
    }
    this.missingOnly.set(value);
    this.skip.set(0);
    this.loadRows();
  }

  /** From the coverage table's "Missing" count: jumps to the translate grid, filtered to just those rows. */
  viewMissing(locale: string): void {
    this.tab.set('translate');
    this.namespace.set('');
    this.search.set('');
    this.missingOnly.set(true);
    this.selectEditLocale(locale);
  }

  page(direction: number): void {
    if (!this.confirmDiscard()) return;
    const next = this.skip() + direction * this.take;
    this.skip.set(Math.max(0, next));
    this.loadRows();
  }

  private loadRows(): void {
    const locale = this.editLocaleCode();
    if (!locale) return;
    this.busy.set(true);
    this.api
      .listForTranslating(locale, {
        ns: this.namespace() || undefined,
        search: this.search() || undefined,
        missingOnly: this.missingOnly() || undefined,
        skip: this.skip(),
        take: this.take,
      })
      .subscribe({
        next: (page) => {
          this.rows.set(page.items.map((item: TranslationView) => ({
            namespace: item.namespace,
            key: item.key,
            // The API puts the default locale's text in `notes` for these rows.
            source: item.notes,
            value: item.value,
            original: item.value,
            needsReview: item.needsReview,
          })));
          this.total.set(page.total);
          this.busy.set(false);
        },
        error: (e) => this.fail(e),
      });
  }

  saveRows(): void {
    const locale = this.editLocaleCode();
    const dirty = this.rows().filter((r) => r.value !== r.original);
    if (!locale || dirty.length === 0) return;

    this.busy.set(true);
    this.api
      .saveEntries(dirty.map((r) => ({
        locale,
        namespace: r.namespace,
        key: r.key,
        value: r.value,
        needsReview: false,
      })))
      .subscribe({
        next: (result) => {
          this.busy.set(false);
          if (result.errors.length) this.error.set({ text: result.errors.slice(0, 3).join(' · ') });
          this.note(msgKey('admin.i18n.msg.stringsSaved', { n: result.created + result.updated }));
          // Reflect the edit in this session immediately.
          this.i18n.reload();
          this.loadRows();
          this.loadCoverage();
          this.loadLocales();
        },
        error: (e) => this.fail(e),
      });
  }

  // ---------------------------------------------------------------- Import / export

  doExport(): void {
    if (!this.exportLocale) return;
    this.busy.set(true);
    this.api.export(this.exportLocale, this.exportFormat, this.exportNamespace || undefined).subscribe({
      next: (blob) => {
        this.busy.set(false);
        const suffix = this.exportNamespace ? `-${this.exportNamespace}` : '';
        this.download(blob, `translations-${this.exportLocale}${suffix}.${this.extFor(this.exportFormat)}`);
      },
      error: (e) => this.fail(e),
    });
  }

  /**
   * The file extension a saved download should have for a given export format. `nested` is still
   * JSON; every other format keeps its own name. Previously this only special-cased `csv`, so
   * choosing Excel saved a real `.xlsx` workbook under a `.json` name — this is the fix for that.
   */
  private extFor(format: ExportFormat): string {
    if (format === 'xlsx') return 'xlsx';
    if (format === 'csv') return 'csv';
    return 'json';
  }

  /** Downloads the current format/namespace selection for every configured language, bundled into one .zip. */
  exportAllLocales(): void {
    const codes = this.locales().map((l) => l.code);
    if (!codes.length) return;
    this.busy.set(true);
    const suffix = this.exportNamespace ? `-${this.exportNamespace}` : '';
    const ext = this.extFor(this.exportFormat);
    const requests = codes.map((code) =>
      this.api.export(code, this.exportFormat, this.exportNamespace || undefined).pipe(
        map((blob) => ({ code, blob })),
      ),
    );
    forkJoin(requests).subscribe({
      next: (results) => {
        Promise.all(results.map(async (r) => ({ code: r.code, bytes: new Uint8Array(await r.blob.arrayBuffer()) })))
          .then((files) => {
            const archive: Record<string, Uint8Array> = {};
            for (const f of files) archive[`translations-${f.code}${suffix}.${ext}`] = f.bytes;
            const zipped = zipSync(archive, { level: 6 });
            this.busy.set(false);
            this.download(new Blob([zipped], { type: 'application/zip' }), `translations-all-languages${suffix}.zip`);
            this.note(msgKey('admin.i18n.msg.exportedAll', { n: codes.length }));
          })
          .catch((e) => this.fail(e));
      },
      error: (e) => this.fail(e),
    });
  }

  /**
   * Sends the chosen file straight to the server, which infers the format from its name. This is the
   * only path for a spreadsheet — `.xlsx` is binary, so it cannot be pasted or carried in a JSON body.
   * A `.zip` (from "Export all languages") is handled separately: it is unpacked client-side and each
   * language file inside is imported in turn, since the server's import endpoint takes one file at a time.
   */
  uploadFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    if (file.name.toLowerCase().endsWith('.zip')) {
      this.uploadZip(file, input);
      return;
    }

    if (!this.importLocale) return;
    this.busy.set(true);
    this.importResult.set(null);
    this.api
      .importFile(file, {
        locale: this.importLocale,
        mode: this.importMode,
        namespace: this.importNamespace || undefined,
        markNeedsReview: this.importNeedsReview,
      })
      .subscribe({
        next: (result) => {
          this.busy.set(false);
          this.importResult.set(result);
          this.note(msgKey('admin.i18n.msg.importedFile', { file: file.name, locale: result.locale }));
          // Clear the picker so choosing the same file again re-fires the change event.
          input.value = '';
          this.afterImport(result.locale);
        },
        error: (e) => {
          input.value = '';
          this.fail(e);
        },
      });
  }

  /**
   * Unpacks a multi-language `.zip` (as produced by "Export all languages") and imports each file
   * inside in turn, matching each entry's filename against a known language code — `translations-hi.json`,
   * `translations-en-common.xlsx`, etc. — so the language selector above isn't needed for this path.
   */
  private async uploadZip(file: File, input: HTMLInputElement): Promise<void> {
    this.busy.set(true);
    this.importResult.set(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const entries = Object.entries(unzipSync(bytes)).filter(([name]) => !name.endsWith('/'));
      if (!entries.length) {
        this.error.set(msgKey('admin.i18n.err.emptyZip', { file: file.name }));
        this.busy.set(false);
        input.value = '';
        return;
      }

      const totals = { created: 0, updated: 0, deleted: 0, skipped: 0, errors: [] as string[] };
      const localesTouched = new Set<string>();
      for (const [name, data] of entries) {
        const locale = this.parseLocaleFromFilename(name);
        if (!locale) {
          totals.errors.push(`${name}: ${this.i18n.t('admin.i18n.err.unknownLanguage')}`);
          continue;
        }
        const entryFile = new File([data], name);
        try {
          const result = await firstValueFrom(
            this.api.importFile(entryFile, {
              locale,
              mode: this.importMode,
              markNeedsReview: this.importNeedsReview,
            }),
          );
          totals.created += result.created;
          totals.updated += result.updated;
          totals.deleted += result.deleted;
          totals.skipped += result.skipped;
          totals.errors.push(...result.errors);
          localesTouched.add(locale);
        } catch (e) {
          totals.errors.push(`${name}: ${e instanceof HttpErrorResponse ? (e.error?.error ?? e.message) : this.i18n.t('admin.i18n.err.importFailed')}`);
        }
      }

      this.importResult.set(totals);
      this.note(msgKey('admin.i18n.msg.importedZip', { n: localesTouched.size, file: file.name }));
      input.value = '';
      this.loadNamespaces();
      this.loadCoverage();
      this.loadLocales();
      if (localesTouched.has(this.editLocaleCode())) this.loadRows();
      this.i18n.reload();
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy.set(false);
    }
  }

  /** Matches a zip entry's filename against the known language codes (longest first, so "en-US" beats "en"). */
  private parseLocaleFromFilename(filename: string): string | null {
    const base = filename.replace(/\.[^./]+$/, '');
    const withoutPrefix = base.startsWith('translations-') ? base.slice('translations-'.length) : base;
    const knownCodes = this.locales().map((l) => l.code).sort((a, b) => b.length - a.length);
    for (const code of knownCodes) {
      if (withoutPrefix === code || withoutPrefix.startsWith(`${code}-`)) return code;
    }
    return withoutPrefix.split('-')[0] || null;
  }

  doImport(): void {
    if (!this.importLocale || !this.importPayload.trim()) return;
    this.busy.set(true);
    this.importResult.set(null);
    this.api
      .import({
        locale: this.importLocale,
        format: this.importFormat,
        mode: this.importMode,
        namespace: this.importNamespace || undefined,
        markNeedsReview: this.importNeedsReview,
        payload: this.importPayload,
      })
      .subscribe({
        next: (result) => {
          this.busy.set(false);
          this.importResult.set(result);
          this.note(msgKey('admin.i18n.msg.imported', { locale: result.locale }));
          this.afterImport(result.locale);
        },
        error: (e) => this.fail(e),
      });
  }

  /** Everything an import invalidates: the namespace list, coverage, counts and the open grid. */
  private afterImport(locale: string): void {
    this.loadNamespaces();
    this.loadCoverage();
    this.loadLocales();
    if (locale === this.editLocaleCode()) this.loadRows();
    // The import may have changed strings this very screen renders.
    this.i18n.reload();
  }

  // ---------------------------------------------------------------- Compare languages

  toggleCompareLocale(code: string, checked: boolean): void {
    const set = new Set(this.compareLocales());
    if (checked) set.add(code);
    else set.delete(code);
    this.compareLocales.set(Array.from(set));
  }

  /**
   * Builds the key × language matrix from the same `listForTranslating` endpoint the side-by-side
   * editor uses — it already pairs every key known in the default locale with a given locale's value
   * (empty when missing), which is exactly what a diff needs. No new API surface required.
   */
  runCompare(): void {
    const codes = this.compareLocales();
    if (codes.length < 2) {
      this.error.set(msgKey('admin.i18n.err.pickTwo'));
      return;
    }
    this.compareLoading.set(true);
    this.compareRows.set([]);
    const requests = codes.map((code) =>
      this.api.listForTranslating(code, { take: 5000 }).pipe(map((page) => ({ code, page }))),
    );
    forkJoin(requests).subscribe({
      next: (results) => {
        const byKey = new Map<string, CompareRow>();
        for (const { code, page } of results) {
          for (const item of page.items) {
            const k = `${item.namespace}.${item.key}`;
            let row = byKey.get(k);
            if (!row) {
              row = { namespace: item.namespace, key: item.key, source: item.notes, values: {} };
              byKey.set(k, row);
            }
            row.values[code] = item.value;
          }
        }
        this.compareRows.set(
          Array.from(byKey.values()).sort((a, b) => (a.namespace + a.key).localeCompare(b.namespace + b.key)),
        );
        this.compareLoading.set(false);
      },
      error: (e) => {
        this.compareLoading.set(false);
        this.fail(e);
      },
    });
  }

  isMissing(row: CompareRow, code: string): boolean {
    return !row.values[code];
  }

  hasDifferences(row: CompareRow): boolean {
    return this.compareLocales().some((code) => this.isMissing(row, code));
  }

  /** Clicking a missing cell jumps to the translate tab, pre-filtered to that exact key, ready to fill in. */
  configureMissing(row: CompareRow, code: string): void {
    this.tab.set('translate');
    this.namespace.set(row.namespace);
    this.search.set(row.key);
    this.missingOnly.set(false);
    this.selectEditLocale(code);
  }

  // ---------------------------------------------------------------- Config registry

  setConfigGroup(group: string): void {
    this.configGroup.set(group);
    this.loadConfig();
  }

  setConfigSearch(search: string): void {
    this.configSearch.set(search);
    this.loadConfig();
  }

  loadConfig(): void {
    this.configFailed.set(false);
    this.configApi.list(this.configGroup() || undefined, this.configSearch() || undefined).subscribe({
      next: (entries) => this.configEntries.set(entries),
      error: (e) => { this.configFailed.set(true); this.fail(e); },
    });
  }

  newConfigEntry(): void {
    this.isNewConfig = true;
    this.configIsSystem = false;
    this.configDraft = ({
      key: '', group: this.configGroup() || 'general', valueType: 'string', value: '',
      defaultValue: '', scope: 'internal', isSecret: false, localized: false, description: '',
    });
    this.openDialog();
  }

  editConfigEntry(e: ConfigEntryView): void {
    this.isNewConfig = false;
    this.configIsSystem = e.isSystem;
    this.configDraft = ({
      key: e.key, group: e.group, valueType: e.valueType,
      // A secret's value is never returned, so the field starts blank: filling it in replaces it.
      value: e.isSecret ? '' : (e.value ?? ''),
      defaultValue: e.defaultValue, scope: e.scope, isSecret: e.isSecret,
      localized: e.localized, description: e.description,
    });
    this.openDialog();
  }

  saveConfigEntry(): void {
    const draft = this.configDraft;
    if (!draft) return;
    this.draftSubmitted = true;
    if (!draft.key.trim()) return;
    this.busy.set(true);
    this.configApi.upsert(draft).subscribe({
      next: () => {
        this.busy.set(false);
        this.closeConfig();
        this.note(msgKey('admin.config.msg.saved', { key: draft.key }));
        this.loadConfig();
        this.configApi.groups().subscribe({ next: (g) => this.configGroups.set(g), error: () => {} });
        // The value may be one this very app renders.
        this.centralConfig.refresh();
      },
      error: (e) => this.fail(e),
    });
  }

  removeConfigEntry(e: ConfigEntryView): void {
    if (!confirm(this.i18n.t('admin.config.confirm.delete', { key: e.key }))) return;
    this.busy.set(true);
    this.configApi.remove(e.key).subscribe({
      next: () => {
        this.busy.set(false);
        this.note(msgKey('admin.config.msg.deleted', { key: e.key }));
        this.loadConfig();
      },
      error: (err) => this.fail(err),
    });
  }

  exportConfig(): void {
    this.busy.set(true);
    this.configApi.export().subscribe({
      next: (blob) => {
        this.busy.set(false);
        this.download(blob, 'app-config.json');
      },
      error: (e) => this.fail(e),
    });
  }

  // ---------------------------------------------------------------- Helpers

  private download(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  private note(text: UiMessage): void {
    this.message.set(text);
    setTimeout(() => this.message.set(null), this.centralConfig.num('ui.toast.durationms', 4000));
  }

  /** Surfaces the API's own validation message; anything else stays generic. */
  private fail(error: unknown): void {
    this.busy.set(false);
    this.error.set(
      error instanceof HttpErrorResponse && typeof error.error?.error === 'string'
        ? { text: error.error.error }
        : msgKey('common.state.error'),
    );
  }
}
