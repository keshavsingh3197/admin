import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { DataRetentionService } from '../../core/services/data-retention.service';
import { DataDomainOverview } from '../../core/models/data-retention.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';

/**
 * Manual, date-ranged purging for time-series data (login audit logs, analytics visits) — on top
 * of the automatic retention-day cleanup already applied every 30 minutes in the background.
 */
@Component({
  selector: 'app-data-retention',
  imports: [FormsModule, DatePipe, DecimalPipe, RouterLink, LoadingStateComponent],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1 class="page-title">Data retention</h1>
          <p class="subtitle">Clear old login logs or analytics visit records for a specific date range, or apply each
            domain's configured retention window immediately. Automatic cleanup already runs every 30 minutes using
            the retention days set in <a routerLink="/settings">Settings</a>.</p>
        </div>
        <button class="btn-secondary" [class.btn-spin]="loading()" type="button" [disabled]="loading()" (click)="reload()">{{ loading() ? 'Refreshing…' : 'Refresh' }}</button>
      </header>

      <div aria-live="polite" aria-atomic="true">
        @if (message()) {
          <div class="banner" [class.ok]="ok()">
            <span class="grow">{{ message() }}</span>
            <button class="btn-link dismiss" type="button" aria-label="Dismiss message" (click)="message.set(null)">✕</button>
          </div>
        }
      </div>

      @if (loading() && !domains().length) {
        <app-loading-state mode="cards" [count]="2" title="Loading retention policies…" />
      } @else if (loadFailed() && !domains().length) {
        <div class="card state" role="alert">
          <strong>The retention overview could not be loaded.</strong>
          <button class="btn-secondary" type="button" (click)="reload()">Try again</button>
        </div>
      } @else if (!domains().length) {
        <div class="card state"><strong>No data domains are configured for retention.</strong></div>
      } @else {
        <div class="domains" [attr.aria-busy]="loading()">
          @for (d of domains(); track d.key) {
            <section class="card domain" [attr.aria-labelledby]="'dr-' + d.key">
              <div class="card-head">
                <div class="grow">
                  <h2 [id]="'dr-' + d.key">{{ d.label }}</h2>
                  <p class="muted">{{ d.description }}</p>
                </div>
                <dl class="stats">
                  <div><dt>Records</dt><dd class="num">{{ d.totalCount | number }}</dd></div>
                  <div><dt>Oldest</dt><dd>{{ d.oldestUtc ? (d.oldestUtc | date:'medium') : '—' }}</dd></div>
                  <div><dt>Newest</dt><dd>{{ d.newestUtc ? (d.newestUtc | date:'medium') : '—' }}</dd></div>
                  <div><dt>Retention</dt><dd>{{ d.retentionDays }} days</dd></div>
                </dl>
              </div>

              <div class="block">
                <h3 class="section-label">Apply the retention window</h3>
                <p class="hint">Deletes every {{ d.label }} record older than {{ d.retentionDays }} days now, instead of waiting for the next automatic sweep.</p>
                <div>
                  <button class="btn-secondary" [class.btn-spin]="busy() === d.key && busyAction() === 'expired'" type="button" [disabled]="busy() !== null"
                    (click)="purgeExpired(d)">
                    {{ busy() === d.key && busyAction() === 'expired' ? 'Working…' : 'Apply retention now (keep last ' + d.retentionDays + ' days)' }}
                  </button>
                </div>
              </div>

              <form class="block range-form" (submit)="$event.preventDefault(); purgeRange(d)" novalidate>
                <h3 class="section-label">Clear a specific date range</h3>
                <div class="range-inputs">
                  <div class="field">
                    <label class="field-label" [attr.for]="'dr-from-' + d.key">From <span class="req" aria-hidden="true">*</span></label>
                    <input class="input" type="date" [id]="'dr-from-' + d.key" name="from-{{ d.key }}" [max]="toDate[d.key] || null" [(ngModel)]="fromDate[d.key]" required />
                  </div>
                  <div class="field">
                    <label class="field-label" [attr.for]="'dr-to-' + d.key">To <span class="req" aria-hidden="true">*</span></label>
                    <input class="input" type="date" [id]="'dr-to-' + d.key" name="to-{{ d.key }}" [min]="fromDate[d.key] || null" [(ngModel)]="toDate[d.key]" required
                           [attr.aria-invalid]="rangeInverted(d.key)" [attr.aria-describedby]="'dr-err-' + d.key" />
                  </div>
                  <button class="btn-danger" [class.btn-spin]="busy() === d.key && busyAction() === 'range'" type="submit"
                    [disabled]="busy() !== null || !fromDate[d.key] || !toDate[d.key] || rangeInverted(d.key)">
                    {{ busy() === d.key && busyAction() === 'range' ? 'Clearing…' : 'Clear range' }}
                  </button>
                </div>
                @if (rangeInverted(d.key)) { <p class="field-error" [id]="'dr-err-' + d.key">“From” must be on or before “To”.</p> }
                <p class="hint">Both days are included. This permanently deletes the matching records and cannot be undone.</p>
              </form>
            </section>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    .page { display: grid; gap: var(--space-4); max-width: 960px; }
    .page-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
    .subtitle { margin: var(--space-1) 0 0; max-width: 70ch; }
    .dismiss { color: inherit; padding: 0 var(--space-1); }
    .state { display: grid; justify-items: center; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; }
    .domains { display: grid; gap: var(--space-4); }
    .domains[aria-busy='true'] { opacity: 0.6; transition: opacity var(--transition); }
    .domain { display: grid; gap: var(--space-4); padding: var(--space-5); }
    .card-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--space-4); }
    .card-head h2 { font-size: var(--text-lg); }
    .card-head .muted { margin: var(--space-1) 0 0; font-size: var(--text-sm); max-width: 50ch; }
    .stats { display: grid; grid-template-columns: repeat(2, minmax(8rem, 1fr)); gap: var(--space-2); margin: 0; }
    .stats div { padding: var(--space-2) var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface-2); }
    .stats dt { color: var(--muted); font-size: var(--text-xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
    .stats dd { margin: 0.1rem 0 0; color: var(--text-strong); font-size: var(--text-sm); font-weight: 600; font-variant-numeric: tabular-nums; }
    .stats dd.num { font-size: var(--text-lg); }
    .block { display: grid; gap: var(--space-2); padding-top: var(--space-4); border-top: 1px solid var(--border); }
    .block .hint { margin: 0; }
    .section-label { margin: 0; font-size: var(--text-base); color: var(--text-strong); }
    .range-inputs { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-3); }
    .range-inputs .field { min-width: 11rem; }
    .req { color: var(--danger); }
    .field-error { margin: 0; color: var(--danger); font-size: var(--text-sm); }
    @media (max-width: 560px) {
      .domain { padding: var(--space-4); }
      .range-inputs .field { flex: 1 1 100%; }
      .range-inputs button, .block button { width: 100%; white-space: normal; }
    }
  `]
})
export class DataRetentionComponent implements OnInit {
  private api = inject(DataRetentionService);

  readonly domains = signal<DataDomainOverview[]>([]);
  readonly loading = signal(true);
  readonly busy = signal<string | null>(null);
  /** Which button on the busy domain is working, so only that one shows a spinner. */
  readonly busyAction = signal<'expired' | 'range' | null>(null);
  readonly loadFailed = signal(false);
  readonly message = signal<string | null>(null);
  readonly ok = signal(false);

  fromDate: Record<string, string> = {};
  toDate: Record<string, string> = {};

  ngOnInit(): void {
    this.reload();
  }

  reload(): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.api.overview().subscribe({
      next: d => { this.domains.set(d); this.loading.set(false); },
      error: (err: HttpErrorResponse) => { this.loading.set(false); this.loadFailed.set(true); this.fail(err, 'Could not load data retention overview.'); },
    });
  }

  /** ISO yyyy-mm-dd strings compare correctly as text. */
  rangeInverted(key: string): boolean {
    const from = this.fromDate[key];
    const to = this.toDate[key];
    return !!from && !!to && from > to;
  }

  purgeExpired(d: DataDomainOverview): void {
    if (this.busy()) return;
    if (!confirm(`Delete every ${d.label} record older than ${d.retentionDays} days now? This cannot be undone.`)) return;
    this.busy.set(d.key);
    this.busyAction.set('expired');
    this.api.purgeExpired(d.key).subscribe({
      next: r => { this.busy.set(null); this.busyAction.set(null); this.succeed(`Removed ${r.deletedCount} record(s) older than ${d.retentionDays} days from ${d.label}.`); this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(null); this.busyAction.set(null); this.fail(err, 'Could not apply retention.'); },
    });
  }

  purgeRange(d: DataDomainOverview): void {
    const from = this.fromDate[d.key];
    const to = this.toDate[d.key];
    if (!from || !to || this.busy() || this.rangeInverted(d.key)) return;
    if (!confirm(`Permanently delete all ${d.label} records from ${from} through ${to}? This cannot be undone.`)) return;

    this.busy.set(d.key);
    this.busyAction.set('range');
    this.api.purgeRange({
      domain: d.key,
      fromUtc: new Date(`${from}T00:00:00.000Z`).toISOString(),
      toUtc: new Date(`${to}T23:59:59.999Z`).toISOString(),
    }).subscribe({
      next: r => { this.busy.set(null); this.busyAction.set(null); this.succeed(`Removed ${r.deletedCount} record(s) from ${d.label} for ${from} – ${to}.`); this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(null); this.busyAction.set(null); this.fail(err, 'Could not clear the selected range.'); },
    });
  }

  private succeed(msg: string): void { this.ok.set(true); this.message.set(msg); }
  private fail(err: HttpErrorResponse, fallback: string): void {
    this.ok.set(false);
    this.message.set(typeof err.error?.error === 'string' ? err.error.error : fallback);
  }
}
