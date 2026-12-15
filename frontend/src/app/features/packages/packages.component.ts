import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { PackageStatus } from '../../core/models/package-inventory.models';
import { PackageInventoryService } from '../../core/services/package-inventory.service';
import { I18nService } from '../../core/services/i18n.service';
import { LoadingStateComponent } from '../../shared/loading-state.component';

type StatusFilter = 'all' | PackageStatus;
type EcosystemFilter = 'all' | 'nuget' | 'npm';

@Component({
  selector: 'app-packages',
  imports: [FormsModule, RouterLink, LoadingStateComponent],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1 class="page-title">{{ t('admin.packages.title') }}</h1>
          <p class="subtitle">{{ t('admin.packages.subtitle') }}</p>
        </div>
        <button type="button" class="btn-secondary" [class.btn-spin]="loading()" [disabled]="loading()" (click)="load(true)">{{ loading() ? t('admin.packages.scanning') : t('common.actions.refresh') }}</button>
      </header>

      @if (error()) {
        <div class="banner" role="alert">
          <span class="grow">{{ error() }}</span>
          <button type="button" class="btn-secondary btn-sm" [disabled]="loading()" (click)="load(true)">{{ t('common.actions.retry') }}</button>
        </div>
      }

      @if (loading() && !inventory()) {
        <app-loading-state mode="table" [count]="4" [title]="t('admin.packages.loading')" [subtitle]="t('admin.packages.loadingSub')" />
      } @else if (inventory(); as result) {
        @switch (result.state) {
          @case ('token-missing') {
            <div class="banner info">{{ t('admin.packages.tokenMissing') }}&nbsp;<a routerLink="/settings">{{ t('admin.nav.settings') }}</a>&nbsp;→ {{ t('admin.packages.settingsSection') }}</div>
          }
          @case ('repo-selection-missing') {
            <div class="banner info">{{ t('admin.packages.repoMissing') }}&nbsp;<a routerLink="/settings">{{ t('admin.nav.settings') }}</a>&nbsp;→ {{ t('admin.packages.settingsSection') }}</div>
          }
          @case ('private-repo-access-denied') {
            <div class="banner" role="alert">{{ t('admin.packages.accessDenied') }}</div>
          }
          @case ('manifest-not-found') {
            <div class="banner warn" role="alert">{{ t('admin.packages.manifestMissing') }}</div>
          }
        }

        @if (result.diagnostics.length) {
          <ul class="diagnostics" [attr.aria-label]="t('admin.packages.warningsAria')">
            @for (d of result.diagnostics; track d) { <li>{{ d }}</li> }
          </ul>
        }

        @if (result.state === 'ready') {
          <section class="summary" [attr.aria-label]="t('admin.packages.summaryAria')">
            <div class="stat"><span>{{ t('admin.nav.packages') }}</span><strong>{{ fmtNum(result.packages.length) }}</strong></div>
            <div class="stat ok"><span>{{ t('admin.packages.status.current') }}</span><strong>{{ fmtNum(currentCount()) }}</strong></div>
            <div class="stat" [class.attention]="actionCount() > 0"><span>{{ t('admin.packages.needAction') }}</span><strong>{{ fmtNum(actionCount()) }}</strong></div>
            <div class="stat"><span>{{ t('admin.packages.references') }}</span><strong>{{ fmtNum(consumerCount()) }}</strong></div>
          </section>
          <p class="scanned hint">{{ t('admin.packages.scanned', { date: fmtDate(result.generatedAtUtc) }) }}</p>

          <form class="card filters" role="search" [attr.aria-label]="t('admin.packages.filterAria')" (submit)="$event.preventDefault()">
            <div class="field search">
              <label class="field-label" for="pkg-q">{{ t('common.actions.search') }}</label>
              <input id="pkg-q" class="input" type="search" name="q" [ngModel]="query()" (ngModelChange)="query.set($event)" [placeholder]="t('admin.packages.searchPlaceholder')">
            </div>
            <div class="field">
              <label class="field-label" for="pkg-eco">{{ t('admin.packages.ecosystem') }}</label>
              <select id="pkg-eco" class="input" name="eco" [ngModel]="ecosystem()" (ngModelChange)="ecosystem.set($event)">
                <option value="all">{{ t('common.label.all') }}</option><option value="nuget">NuGet</option><option value="npm">npm</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="pkg-status">{{ t('common.label.status') }}</label>
              <select id="pkg-status" class="input" name="status" [ngModel]="status()" (ngModelChange)="status.set($event)">
                <option value="all">{{ t('common.label.all') }}</option><option value="upgrade-required">{{ t('admin.packages.status.upgrade') }}</option><option value="publish-required">{{ t('admin.packages.status.publish') }}</option><option value="current">{{ t('admin.packages.status.current') }}</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="pkg-repo">{{ t('admin.packages.repository') }}</label>
              <select id="pkg-repo" class="input" name="repo" [ngModel]="repository()" (ngModelChange)="repository.set($event)">
                <option value="all">{{ t('common.label.all') }}</option>
                @for (name of repositories(); track name) { <option [value]="name">{{ name }}</option> }
              </select>
            </div>
            @if (hasFilters()) { <button class="btn-ghost clear" type="button" (click)="clearFilters()">{{ t('common.actions.clearFilters') }}</button> }
          </form>

          <p class="sr-only" aria-live="polite">{{ t('admin.packages.shown', { n: filtered().length, total: result.packages.length }) }}</p>

          <div class="card card-flush">
            <div class="table-scroll" tabindex="0" [attr.aria-label]="t('admin.nav.packages')" [class.refreshing]="loading()">
              <table class="tbl" [attr.aria-busy]="loading()">
                <thead><tr><th scope="col">{{ t('admin.packages.col.package') }}</th><th scope="col">{{ t('admin.packages.col.source') }}</th><th scope="col">{{ t('admin.packages.col.published') }}</th><th scope="col">{{ t('common.label.status') }}</th><th scope="col">{{ t('admin.packages.col.consumers') }}</th></tr></thead>
                <tbody>
                  @for (item of filtered(); track item.ecosystem + ':' + item.name) {
                    <tr>
                      <td class="pkg"><span class="ecosystem">{{ item.ecosystem }}</span><strong>{{ item.name }}</strong><small>{{ item.repository }}</small></td>
                      <td><code>{{ item.sourceVersion }}</code></td>
                      <td>
                        <div class="version-stack">
                          <code>{{ item.publishedVersion ?? t('admin.packages.notDetected') }}</code>
                          @if (item.publishedVersions?.length) {
                            <small>{{ t('admin.packages.versions') }} {{ item.publishedVersions!.slice(0, 5).join(', ') }}{{ item.publishedVersions!.length > 5 ? '…' : '' }}</small>
                          }
                          @if (item.tags?.length) {
                            <small>{{ t('admin.packages.tags') }} {{ item.tags!.slice(0, 5).join(', ') }}{{ item.tags!.length > 5 ? '…' : '' }}</small>
                          }
                        </div>
                      </td>
                      <td><span class="status" [class]="statusTone(item.status)">{{ statusLabel(item.status) }}</span></td>
                      <td class="consumers">
                        @if (item.consumers.length === 0) { <span class="muted">{{ t('admin.packages.noConsumers') }}</span> }
                        @for (consumer of item.consumers; track consumer.project) {
                          <div class="consumer" [class.drift]="!consumer.isCurrent">
                            <span>{{ consumer.project }}</span>
                            <code>{{ consumer.requestedVersion }}@if (!consumer.isCurrent) { <span class="sr-only"> ({{ t('admin.packages.outOfDate') }})</span> }</code>
                          </div>
                        }
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="5">
                      <div class="empty">
                        <strong>{{ result.packages.length ? t('admin.packages.noMatch') : t('admin.packages.noneFound') }}</strong>
                        @if (hasFilters()) { <button class="btn-secondary btn-sm" type="button" (click)="clearFilters()">{{ t('common.actions.clearFilters') }}</button> }
                      </div>
                    </td></tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        }
      }
    </div>
  `,
  styles: [`
    .page { display: grid; gap: var(--space-4); }
    .page-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
    .subtitle { margin: var(--space-1) 0 0; max-width: 70ch; }
    .banner a { color: inherit; font-weight: 650; text-decoration: underline; }
    .diagnostics { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
    .diagnostics li { padding: var(--space-2) var(--space-3); border: 1px solid var(--warning-border); border-radius: var(--radius-md); background: var(--warning-soft); color: var(--text); font-size: var(--text-sm); }
    .summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-3); }
    .stat { display: flex; flex-direction: column; gap: var(--space-1); padding: var(--space-3) var(--space-4); border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-sm); }
    .stat span { color: var(--muted); font-size: var(--text-xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
    .stat strong { font-size: var(--text-xl); color: var(--text-strong); font-variant-numeric: tabular-nums; }
    .stat.ok strong { color: var(--success); }
    .stat.attention { border-color: var(--warning-border); }
    .stat.attention strong { color: var(--warning); }
    .scanned { margin: calc(var(--space-2) * -1) 0 0; }
    .filters { display: grid; grid-template-columns: 2fr repeat(3, minmax(0, 1fr)) auto; align-items: end; gap: var(--space-3); }
    .table-scroll { max-height: min(72vh, 52rem); overflow: auto; transition: opacity var(--transition); }
    .table-scroll.refreshing { opacity: 0.55; }
    .tbl { min-width: 850px; }
    .tbl th { position: sticky; top: 0; z-index: 1; }
    .tbl td { vertical-align: top; font-size: var(--text-sm); }
    .pkg strong, .pkg small { display: block; }
    .pkg small { margin-top: 0.15rem; color: var(--muted); }
    .ecosystem { display: inline-block; margin-bottom: 0.2rem; color: var(--brand); font-size: 0.65rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
    code { font-size: var(--text-xs); color: var(--text); }
    .version-stack { display: flex; flex-direction: column; gap: 0.15rem; }
    .version-stack small { color: var(--muted); }
    .consumers { min-width: 16rem; }
    .consumer { display: flex; justify-content: space-between; gap: var(--space-4); padding: 0.15rem 0; color: var(--muted); font-size: var(--text-xs); }
    .consumer.drift, .consumer.drift code { color: var(--danger); font-weight: 600; }
    @media (max-width: 860px) {
      .summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .filters { grid-template-columns: 1fr 1fr; }
      .filters .search { grid-column: 1 / -1; }
    }
    @media (max-width: 480px) { .filters { grid-template-columns: 1fr; } .page-head > button { width: 100%; } }
  `]
})
export class PackagesComponent implements OnInit {
  private readonly api = inject(PackageInventoryService);
  readonly i18n = inject(I18nService);
  readonly inventory = signal<import('../../core/models/package-inventory.models').PackageInventory | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly query = signal('');
  readonly ecosystem = signal<EcosystemFilter>('all');
  readonly status = signal<StatusFilter>('all');
  readonly repository = signal('all');
  readonly repositories = computed(() => [...new Set(this.inventory()?.packages.map(x => x.repository) ?? [])].sort());
  readonly filtered = computed(() => {
    const query = this.query().trim().toLowerCase();
    return (this.inventory()?.packages ?? []).filter(item =>
      (this.ecosystem() === 'all' || item.ecosystem === this.ecosystem()) &&
      (this.status() === 'all' || item.status === this.status()) &&
      (this.repository() === 'all' || item.repository === this.repository()) &&
      (!query || item.name.toLowerCase().includes(query) || item.consumers.some(x => x.project.toLowerCase().includes(query))));
  });
  readonly currentCount = computed(() => this.inventory()?.packages.filter(x => x.status === 'current').length ?? 0);
  readonly actionCount = computed(() => this.inventory()?.packages.filter(x => x.status !== 'current').length ?? 0);
  readonly consumerCount = computed(() => this.inventory()?.packages.reduce((sum, item) => sum + item.consumers.length, 0) ?? 0);

  t(key: string, params?: Record<string, string | number>): string { return this.i18n.t(key, params); }
  private intlLocale(): string { return this.i18n.locale() === 'hi' ? 'hi-IN' : 'en-IN'; }
  fmtNum(n: number): string { return new Intl.NumberFormat(this.intlLocale()).format(n); }
  fmtDate(value: string): string { const d = new Date(value); return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(this.intlLocale(), { dateStyle: 'medium', timeStyle: 'medium' }).format(d); }

  ngOnInit(): void { this.load(); }
  load(refresh = false): void {
    this.loading.set(true); this.error.set(null);
    this.api.get(refresh).subscribe({
      next: result => { this.inventory.set(result); this.loading.set(false); },
      error: (error: HttpErrorResponse) => { this.loading.set(false); this.error.set(typeof error.error?.error === 'string' ? error.error.error : this.t('admin.packages.loadFailed')); }
    });
  }
  readonly hasFilters = computed(() => !!this.query().trim() || this.ecosystem() !== 'all' || this.status() !== 'all' || this.repository() !== 'all');
  clearFilters(): void { this.query.set(''); this.ecosystem.set('all'); this.status.set('all'); this.repository.set('all'); }
  /** Maps a package status onto the shared badge tone vocabulary in styles.css. */
  statusTone(status: PackageStatus): string {
    return status === 'current' ? 'ok' : status === 'publish-required' ? 'warn' : 'danger';
  }
  statusLabel(status: PackageStatus): string {
    return this.t(status === 'current' ? 'admin.packages.status.current' : status === 'publish-required' ? 'admin.packages.status.publish' : 'admin.packages.status.upgrade');
  }
}
