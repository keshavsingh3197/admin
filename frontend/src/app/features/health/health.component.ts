import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { HealthService } from '../../core/services/health.service';
import { I18nService } from '../../core/services/i18n.service';
import { HealthCheck, HealthReport, HealthStatus } from '../../core/models/health.models';
import { EcosystemStatusReport } from '../../core/models/analytics.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';

type StatusFilter = 'all' | HealthStatus;

/**
 * Diagnostic sweep across the pieces most likely to silently drift (stale RBAC data, a dead
 * website link, Mongo connectivity, retention settings out of range) so problems surface here
 * first instead of as a live "unexpected error" for an admin.
 */
@Component({
  selector: 'app-health',
  imports: [RouterLink, LoadingStateComponent],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1 class="page-title">{{ t('admin.health.title') }}</h1>
          <p class="subtitle">{{ t('admin.health.subtitle') }}</p>
        </div>
        <button class="btn-secondary" [class.btn-spin]="loading()" type="button" [disabled]="loading()" (click)="reload()">{{ loading() ? t('admin.health.checking') : t('admin.health.runAgain') }}</button>
      </header>

      @if (error()) {
        <div class="banner" role="alert">
          <span class="grow">{{ error() }}</span>
          <button class="btn-secondary btn-sm" type="button" [disabled]="loading()" (click)="reload()">{{ t('common.actions.retry') }}</button>
        </div>
      }

      @if (loading() && !report()) {
        <app-loading-state mode="cards" [count]="4" [title]="t('admin.health.loading')" />
      } @else if (report(); as r) {
        <section class="overall" role="status" [class.healthy]="r.errorCount === 0 && r.warningCount === 0" [class.degraded]="r.errorCount === 0 && r.warningCount > 0">
          <span class="overall-dot" aria-hidden="true"></span>
          <div class="grow">
            <strong>{{ overallLabel() }}</strong>
            <span>{{ overallMessage() }}</span>
          </div>
          <small class="generated">{{ t('admin.health.generated', { date: fmtDate(r.generatedAtUtc) }) }}</small>
        </section>

        <div class="filters" role="group" [attr.aria-label]="t('admin.health.filterAria')">
          <button type="button" class="seg" [class.on]="statusFilter() === 'all'" [attr.aria-pressed]="statusFilter() === 'all'" (click)="statusFilter.set('all')">{{ t('common.label.all') }} <span class="n">{{ r.checks.length }}</span></button>
          <button type="button" class="seg error" [class.on]="statusFilter() === 'error'" [attr.aria-pressed]="statusFilter() === 'error'" (click)="statusFilter.set('error')">{{ t('admin.health.errors') }} <span class="n">{{ r.errorCount }}</span></button>
          <button type="button" class="seg warning" [class.on]="statusFilter() === 'warning'" [attr.aria-pressed]="statusFilter() === 'warning'" (click)="statusFilter.set('warning')">{{ t('admin.health.warnings') }} <span class="n">{{ r.warningCount }}</span></button>
          <button type="button" class="seg ok" [class.on]="statusFilter() === 'ok'" [attr.aria-pressed]="statusFilter() === 'ok'" (click)="statusFilter.set('ok')">{{ t('admin.health.status.ok') }} <span class="n">{{ r.okCount }}</span></button>
        </div>

        <div class="body" [attr.aria-busy]="loading()">
          @if (loading()) {
            <div class="loading-overlay" role="status"><span class="spinner" aria-hidden="true"></span> {{ t('common.state.refreshing') }}</div>
          }

          @for (group of filteredGroups(); track group.category) {
            <section class="category" [attr.aria-labelledby]="'hc-' + $index">
              <h2 [id]="'hc-' + $index">{{ group.category }} <span class="n">{{ group.checks.length }}</span></h2>
              <ul class="checks">
                @for (c of group.checks; track c.key) {
                  <li class="check" [class.ok]="c.status === 'ok'" [class.warning]="c.status === 'warning'" [class.error]="c.status === 'error'">
                    <div class="check-head">
                      <span class="dot" aria-hidden="true"></span>
                      <strong class="grow">{{ c.label }}</strong>
                      <span class="status" [class.ok]="c.status === 'ok'" [class.warn]="c.status === 'warning'" [class.danger]="c.status === 'error'">{{ statusText(c.status) }}</span>
                    </div>
                    <p>{{ c.message }}</p>
                    @if ((c.durationMs !== null && c.durationMs !== undefined) || (c.actionRoute && c.status !== 'ok')) {
                      <div class="check-foot">
                        <span>@if (c.durationMs !== null && c.durationMs !== undefined) { {{ t('common.unit.ms', { n: c.durationMs }) }} }</span>
                        @if (c.actionRoute && c.status !== 'ok') { <a [routerLink]="c.actionRoute" [attr.aria-label]="t('admin.health.reviewAria', { name: c.label })">{{ t('admin.health.review') }} →</a> }
                      </div>
                    }
                  </li>
                }
              </ul>
            </section>
          }

          @if (filteredGroups().length === 0) {
            <div class="card empty">
              <strong>{{ statusFilter() === 'all' ? t('admin.health.noChecks') : t('admin.health.noChecksOf', { status: statusText(statusFilter()) }) }}</strong>
              @if (statusFilter() !== 'all') { <button class="btn-secondary btn-sm" type="button" (click)="statusFilter.set('all')">{{ t('admin.health.showAll') }}</button> }
            </div>
          }

          <section class="category" aria-labelledby="hc-live">
            @if (liveStatus(); as ls) {
              <h2 id="hc-live">{{ t('admin.health.live') }} <span class="n">{{ t('admin.health.operationalCount', { n: ls.healthyCount, total: ls.totalCount }) }}</span></h2>
              <ul class="checks">
                @for (svc of ls.services; track svc.key) {
                  <li class="check" [class.ok]="svc.status === 'operational'" [class.warning]="svc.status === 'degraded'" [class.error]="svc.status === 'down'">
                    <div class="check-head">
                      <span class="dot" aria-hidden="true"></span>
                      <strong class="grow">{{ svc.name }}</strong>
                      <span class="status" [class.ok]="svc.status === 'operational'" [class.warn]="svc.status === 'degraded'" [class.danger]="svc.status === 'down'">{{ serviceStatus(svc.status) }}</span>
                    </div>
                    <p class="url">{{ svc.category.toUpperCase() }} · {{ svc.url }}</p>
                    <div class="check-foot">
                      <span>{{ svc.httpStatus ? 'HTTP ' + svc.httpStatus : t('admin.health.unreachable') }}@if (svc.latencyMs !== null) { · {{ t('common.unit.ms', { n: svc.latencyMs }) }} }</span>
                      @if (svc.note) { <span>{{ svc.note }}</span> }
                    </div>
                  </li>
                }
              </ul>
            } @else {
              <h2 id="hc-live">{{ t('admin.health.live') }}</h2>
              @if (liveError()) {
                <p class="muted">{{ t('admin.health.liveFailed') }} <button class="btn-link" type="button" (click)="loadLive()">{{ t('common.actions.retry') }}</button></p>
              } @else {
                <app-loading-state mode="inline" [compact]="true" [title]="t('admin.health.pinging')" />
              }
            }
          </section>
        </div>
      }
    </div>
  `,
  styles: [`
    .page { display: grid; gap: var(--space-4); }
    .page-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
    .subtitle { margin: var(--space-1) 0 0; max-width: 70ch; }
    .overall { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-4); border: 1px solid var(--danger-border); border-left-width: 4px; border-radius: var(--radius-md); background: var(--surface); }
    .overall.healthy { border-color: var(--success-border); }
    .overall.degraded { border-color: var(--warning-border); }
    .overall div { display: flex; flex-direction: column; gap: 0.15rem; min-width: 12rem; }
    .overall strong { font-size: var(--text-md); color: var(--text-strong); }
    .overall span, .generated { color: var(--muted); font-size: var(--text-sm); }
    .overall-dot { width: 12px; height: 12px; border-radius: 50%; background: var(--danger); flex: none; }
    .overall.healthy .overall-dot { background: var(--success); }
    .overall.degraded .overall-dot { background: var(--warning); }
    .filters { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .seg { display: inline-flex; align-items: center; gap: var(--space-2); padding: 0.35rem 0.8rem; border: 1px solid var(--border-strong); border-radius: var(--radius-pill); background: var(--surface); color: var(--text); font: inherit; font-size: var(--text-sm); font-weight: 600; cursor: pointer; }
    .seg:hover { background: var(--surface-2); }
    .seg.on { border-color: var(--brand); background: var(--brand-soft); color: var(--brand); }
    .seg.error .n { background: var(--danger-soft); color: var(--danger); }
    .seg.warning .n { background: var(--warning-soft); color: var(--warning); }
    .seg.ok .n { background: var(--success-soft); color: var(--success); }
    .n { display: inline-block; min-width: 1.5rem; padding: 0 0.4rem; border-radius: var(--radius-pill); background: var(--surface-3); color: var(--muted); font-size: var(--text-xs); font-weight: 600; text-align: center; font-variant-numeric: tabular-nums; }
    .body { position: relative; display: grid; gap: var(--space-5); }
    .loading-overlay { position: absolute; inset: 0; z-index: 2; display: flex; align-items: flex-start; justify-content: center; gap: var(--space-2); padding-top: var(--space-6); background: color-mix(in srgb, var(--bg) 65%, transparent); border-radius: var(--radius-md); color: var(--muted); font-size: var(--text-base); }
    .spinner { width: 18px; height: 18px; border: 2px solid var(--border); border-top-color: var(--brand); border-radius: 50%; animation: admSpin 0.7s linear infinite; }
    .category h2 { display: flex; align-items: center; gap: var(--space-2); margin: 0 0 var(--space-2); font-size: var(--text-md); }
    .checks { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: var(--space-3); margin: 0; padding: 0; list-style: none; }
    .check { display: flex; flex-direction: column; padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface); }
    .check-head { display: flex; align-items: center; gap: var(--space-2); }
    .check-head strong { color: var(--text); font-size: var(--text-base); }
    .check-head .status { text-transform: capitalize; }
    .check p { margin: var(--space-2) 0 0; color: var(--muted); font-size: var(--text-sm); overflow-wrap: anywhere; }
    .check-foot { display: flex; justify-content: space-between; gap: var(--space-2); margin-top: auto; padding-top: var(--space-2); color: var(--muted); font-size: var(--text-xs); }
    .check-foot a { font-weight: 600; }
    .dot { width: 9px; height: 9px; border-radius: 50%; flex: none; background: var(--faint); }
    .check.ok .dot { background: var(--success); }
    .check.warning .dot { background: var(--warning); }
    .check.error .dot { background: var(--danger); }
    .check.error { border-color: var(--danger-border); }
    .check.warning { border-color: var(--warning-border); }
    .empty { display: grid; justify-items: center; gap: var(--space-2); }
    @media (max-width: 560px) { .page-head > button { width: 100%; } }
  `]
})
export class HealthComponent implements OnInit {
  private api = inject(HealthService);
  readonly i18n = inject(I18nService);

  readonly report = signal<HealthReport | null>(null);
  readonly liveStatus = signal<EcosystemStatusReport | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly liveError = signal(false);
  /** A signal (not a plain field) so `filteredGroups` recomputes when the filter changes. */
  readonly statusFilter = signal<StatusFilter>('all');

  readonly filteredGroups = computed(() => {
    const r = this.report();
    if (!r) return [];
    const filter = this.statusFilter();
    const checks = filter === 'all' ? r.checks : r.checks.filter((c) => c.status === filter);
    const byCategory = new Map<string, HealthCheck[]>();
    for (const c of checks) {
      const list = byCategory.get(c.category) ?? [];
      list.push(c);
      byCategory.set(c.category, list);
    }
    return Array.from(byCategory.entries()).map(([category, items]) => ({ category, checks: items }));
  });

  overallLabel(): string { const report = this.report(); return this.t(report?.errorCount ? 'admin.health.actionRequired' : report?.warningCount ? 'admin.health.degraded' : 'admin.health.allOperational'); }
  overallMessage(): string { const report = this.report(); return report?.errorCount ? this.t('admin.health.errorsNeedAttention', { n: report.errorCount }) : report?.warningCount ? this.t('admin.health.warningsToReview', { n: report.warningCount }) : this.t('admin.health.allPassed'); }

  statusText(status: StatusFilter): string {
    return this.t(status === 'error' ? 'admin.health.status.error' : status === 'warning' ? 'admin.health.status.warning' : status === 'ok' ? 'admin.health.status.ok' : 'common.label.all');
  }

  /** The live sweep's status words (operational / degraded / down), in the active language. */
  serviceStatus(status: string): string {
    const key = status === 'operational' ? 'admin.health.status.operational' : status === 'degraded' ? 'admin.health.degraded' : status === 'down' ? 'admin.health.status.down' : '';
    return key ? this.t(key) : status;
  }

  t(key: string, params?: Record<string, string | number>): string { return this.i18n.t(key, params); }

  fmtDate(value: string): string {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(this.i18n.locale() === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'medium' }).format(d);
  }

  ngOnInit(): void {
    this.reload();
  }

  reload(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.checks().subscribe({
      next: (r) => { this.report.set(r); this.loading.set(false); },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        this.error.set(typeof err.error?.error === 'string' ? err.error.error : this.t('admin.health.loadFailed'));
      },
    });
    this.loadLive();
  }

  loadLive(): void {
    this.liveError.set(false);
    this.api.ecosystemStatus(true).subscribe({
      next: (s) => this.liveStatus.set(s),
      // Keep the last good sweep on screen; only an empty section offers a retry.
      error: () => this.liveError.set(true),
    });
  }
}
