import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { HealthService } from '../../core/services/health.service';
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
  imports: [DatePipe, RouterLink, LoadingStateComponent],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1 class="page-title">System health</h1>
          <p class="subtitle">Diagnostic checks across the database, RBAC data, websites and settings, plus the live ecosystem endpoints.</p>
        </div>
        <button class="btn-secondary" [class.btn-spin]="loading()" type="button" [disabled]="loading()" (click)="reload()">{{ loading() ? 'Checking…' : 'Run checks again' }}</button>
      </header>

      @if (error()) {
        <div class="banner" role="alert">
          <span class="grow">{{ error() }}</span>
          <button class="btn-secondary btn-sm" type="button" [disabled]="loading()" (click)="reload()">Try again</button>
        </div>
      }

      @if (loading() && !report()) {
        <app-loading-state mode="cards" [count]="4" title="Running system health checks…" />
      } @else if (report(); as r) {
        <section class="overall" role="status" [class.healthy]="r.errorCount === 0 && r.warningCount === 0" [class.degraded]="r.errorCount === 0 && r.warningCount > 0">
          <span class="overall-dot" aria-hidden="true"></span>
          <div class="grow">
            <strong>{{ overallLabel() }}</strong>
            <span>{{ overallMessage() }}</span>
          </div>
          <small class="generated">Generated {{ r.generatedAtUtc | date:'medium' }}</small>
        </section>

        <div class="filters" role="group" aria-label="Filter checks by status">
          <button type="button" class="seg" [class.on]="statusFilter() === 'all'" [attr.aria-pressed]="statusFilter() === 'all'" (click)="statusFilter.set('all')">All <span class="n">{{ r.checks.length }}</span></button>
          <button type="button" class="seg error" [class.on]="statusFilter() === 'error'" [attr.aria-pressed]="statusFilter() === 'error'" (click)="statusFilter.set('error')">Errors <span class="n">{{ r.errorCount }}</span></button>
          <button type="button" class="seg warning" [class.on]="statusFilter() === 'warning'" [attr.aria-pressed]="statusFilter() === 'warning'" (click)="statusFilter.set('warning')">Warnings <span class="n">{{ r.warningCount }}</span></button>
          <button type="button" class="seg ok" [class.on]="statusFilter() === 'ok'" [attr.aria-pressed]="statusFilter() === 'ok'" (click)="statusFilter.set('ok')">OK <span class="n">{{ r.okCount }}</span></button>
        </div>

        <div class="body" [attr.aria-busy]="loading()">
          @if (loading()) {
            <div class="loading-overlay" role="status"><span class="spinner" aria-hidden="true"></span> Refreshing…</div>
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
                        <span>@if (c.durationMs !== null && c.durationMs !== undefined) { {{ c.durationMs }} ms }</span>
                        @if (c.actionRoute && c.status !== 'ok') { <a [routerLink]="c.actionRoute" [attr.aria-label]="'Review ' + c.label">Review →</a> }
                      </div>
                    }
                  </li>
                }
              </ul>
            </section>
          }

          @if (filteredGroups().length === 0) {
            <div class="card empty">
              <strong>No {{ statusFilter() === 'all' ? '' : statusText(statusFilter()).toLowerCase() + ' ' }}checks.</strong>
              @if (statusFilter() !== 'all') { <button class="btn-secondary btn-sm" type="button" (click)="statusFilter.set('all')">Show all checks</button> }
            </div>
          }

          <section class="category" aria-labelledby="hc-live">
            @if (liveStatus(); as ls) {
              <h2 id="hc-live">Live ecosystem endpoints <span class="n">{{ ls.healthyCount }}/{{ ls.totalCount }} operational</span></h2>
              <ul class="checks">
                @for (svc of ls.services; track svc.key) {
                  <li class="check" [class.ok]="svc.status === 'operational'" [class.warning]="svc.status === 'degraded'" [class.error]="svc.status === 'down'">
                    <div class="check-head">
                      <span class="dot" aria-hidden="true"></span>
                      <strong class="grow">{{ svc.name }}</strong>
                      <span class="status" [class.ok]="svc.status === 'operational'" [class.warn]="svc.status === 'degraded'" [class.danger]="svc.status === 'down'">{{ svc.status }}</span>
                    </div>
                    <p class="url">{{ svc.category.toUpperCase() }} · {{ svc.url }}</p>
                    <div class="check-foot">
                      <span>{{ svc.httpStatus ? 'HTTP ' + svc.httpStatus : 'Unreachable' }}@if (svc.latencyMs !== null) { · {{ svc.latencyMs }} ms }</span>
                      @if (svc.note) { <span>{{ svc.note }}</span> }
                    </div>
                  </li>
                }
              </ul>
            } @else {
              <h2 id="hc-live">Live ecosystem endpoints</h2>
              @if (liveError()) {
                <p class="muted">The live endpoint sweep could not be loaded. <button class="btn-link" type="button" (click)="loadLive()">Try again</button></p>
              } @else {
                <app-loading-state mode="inline" [compact]="true" title="Pinging ecosystem endpoints…" />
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

  overallLabel(): string { const report = this.report(); return report?.errorCount ? 'Action required' : report?.warningCount ? 'Degraded' : 'All systems operational'; }
  overallMessage(): string { const report = this.report(); return report?.errorCount ? `${report.errorCount} check(s) require attention.` : report?.warningCount ? `${report.warningCount} warning(s) should be reviewed.` : 'All diagnostic checks completed successfully.'; }

  statusText(status: StatusFilter): string {
    return status === 'error' ? 'Error' : status === 'warning' ? 'Warning' : status === 'ok' ? 'OK' : 'All';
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
        this.error.set(typeof err.error?.error === 'string' ? err.error.error : 'Could not run health checks.');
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
