import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { DataRetentionService } from '../../core/services/data-retention.service';
import { I18nService } from '../../core/services/i18n.service';
import { DataDomainOverview } from '../../core/models/data-retention.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';

/**
 * Manual, date-ranged purging for time-series data (login audit logs, analytics visits) — on top
 * of the automatic retention-day cleanup already applied every 30 minutes in the background.
 */
@Component({
  selector: 'app-data-retention',
  imports: [FormsModule, RouterLink, LoadingStateComponent],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1 class="page-title">{{ t('admin.nav.dataRetention') }}</h1>
          <p class="subtitle">{{ t('admin.retention.subtitle') }}
            <a routerLink="/settings">{{ t('admin.nav.settings') }}</a></p>
        </div>
        <button class="btn-secondary" [class.btn-spin]="loading()" type="button" [disabled]="loading()" (click)="reload()">{{ loading() ? t('common.state.refreshing') : t('common.actions.refresh') }}</button>
      </header>

      <div aria-live="polite" aria-atomic="true">
        @if (message()) {
          <div class="banner" [class.ok]="ok()">
            <span class="grow">{{ message() }}</span>
            <button class="btn-link dismiss" type="button" [attr.aria-label]="t('common.actions.dismissMessage')" (click)="message.set(null)">✕</button>
          </div>
        }
      </div>

      @if (loading() && !domains().length) {
        <app-loading-state mode="cards" [count]="2" [title]="t('admin.retention.loading')" />
      } @else if (loadFailed() && !domains().length) {
        <div class="card state" role="alert">
          <strong>{{ t('admin.retention.loadFailed') }}</strong>
          <button class="btn-secondary" type="button" (click)="reload()">{{ t('common.actions.retry') }}</button>
        </div>
      } @else if (!domains().length) {
        <div class="card state"><strong>{{ t('admin.retention.empty') }}</strong></div>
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
                  <div><dt>{{ t('admin.retention.records') }}</dt><dd class="num">{{ fmtNum(d.totalCount) }}</dd></div>
                  <div><dt>{{ t('admin.retention.oldest') }}</dt><dd>{{ d.oldestUtc ? fmtDate(d.oldestUtc) : '—' }}</dd></div>
                  <div><dt>{{ t('admin.retention.newest') }}</dt><dd>{{ d.newestUtc ? fmtDate(d.newestUtc) : '—' }}</dd></div>
                  <div><dt>{{ t('admin.retention.retention') }}</dt><dd>{{ t('admin.retention.days', { n: fmtNum(d.retentionDays) }) }}</dd></div>
                </dl>
              </div>

              <div class="block">
                <h3 class="section-label">{{ t('admin.retention.applyTitle') }}</h3>
                <p class="hint">{{ t('admin.retention.applyHint', { label: d.label, n: d.retentionDays }) }}</p>
                <div>
                  <button class="btn-secondary" [class.btn-spin]="busy() === d.key && busyAction() === 'expired'" type="button" [disabled]="busy() !== null"
                    (click)="purgeExpired(d)">
                    {{ busy() === d.key && busyAction() === 'expired' ? t('admin.retention.working') : t('admin.retention.applyNow', { n: d.retentionDays }) }}
                  </button>
                </div>
              </div>

              <form class="block range-form" (submit)="$event.preventDefault(); purgeRange(d)" novalidate>
                <h3 class="section-label">{{ t('admin.retention.rangeTitle') }}</h3>
                <div class="range-inputs">
                  <div class="field">
                    <label class="field-label" [attr.for]="'dr-from-' + d.key">{{ t('common.label.from') }} <span class="req" aria-hidden="true">*</span></label>
                    <input class="input" type="date" [id]="'dr-from-' + d.key" name="from-{{ d.key }}" [max]="toDate[d.key] || null" [(ngModel)]="fromDate[d.key]" required />
                  </div>
                  <div class="field">
                    <label class="field-label" [attr.for]="'dr-to-' + d.key">{{ t('common.label.to') }} <span class="req" aria-hidden="true">*</span></label>
                    <input class="input" type="date" [id]="'dr-to-' + d.key" name="to-{{ d.key }}" [min]="fromDate[d.key] || null" [(ngModel)]="toDate[d.key]" required
                           [attr.aria-invalid]="rangeInverted(d.key)" [attr.aria-describedby]="'dr-err-' + d.key" />
                  </div>
                  <button class="btn-danger" [class.btn-spin]="busy() === d.key && busyAction() === 'range'" type="submit"
                    [disabled]="busy() !== null || !fromDate[d.key] || !toDate[d.key] || rangeInverted(d.key)">
                    {{ busy() === d.key && busyAction() === 'range' ? t('admin.retention.clearing') : t('admin.retention.clearRange') }}
                  </button>
                </div>
                @if (rangeInverted(d.key)) { <p class="field-error" [id]="'dr-err-' + d.key">{{ t('admin.retention.rangeInverted') }}</p> }
                <p class="hint">{{ t('admin.retention.rangeHint') }}</p>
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
  readonly i18n = inject(I18nService);

  t(key: string, params?: Record<string, string | number>): string { return this.i18n.t(key, params); }

  private intlLocale(): string { return this.i18n.locale() === 'hi' ? 'hi-IN' : 'en-IN'; }

  fmtNum(n: number): string { return new Intl.NumberFormat(this.intlLocale()).format(n); }

  fmtDate(value: string): string {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(this.intlLocale(), { dateStyle: 'medium', timeStyle: 'medium' }).format(d);
  }

  /** A yyyy-mm-dd picked in a date input, shown as a calendar day in the active language. */
  private fmtDay(value: string): string {
    const d = new Date(`${value}T00:00:00`);
    return Number.isNaN(d.getTime()) ? value : new Intl.DateTimeFormat(this.intlLocale(), { dateStyle: 'medium' }).format(d);
  }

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
      error: (err: HttpErrorResponse) => { this.loading.set(false); this.loadFailed.set(true); this.fail(err, this.t('admin.retention.loadFailedShort')); },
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
    if (!confirm(this.t('admin.retention.confirmApply', { label: d.label, n: d.retentionDays }))) return;
    this.busy.set(d.key);
    this.busyAction.set('expired');
    this.api.purgeExpired(d.key).subscribe({
      next: r => { this.busy.set(null); this.busyAction.set(null); this.succeed(this.t('admin.retention.applied', { n: this.fmtNum(r.deletedCount), days: d.retentionDays, label: d.label })); this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(null); this.busyAction.set(null); this.fail(err, this.t('admin.retention.applyFailed')); },
    });
  }

  purgeRange(d: DataDomainOverview): void {
    const from = this.fromDate[d.key];
    const to = this.toDate[d.key];
    if (!from || !to || this.busy() || this.rangeInverted(d.key)) return;
    // A bare 'YYYY-MM-DD' parses as UTC midnight; the time suffix makes these local calendar days,
    // matching the dates shown in the confirmation. The end is the last millisecond before the
    // following local midnight (setDate is DST-safe).
    const start = new Date(`${from}T00:00`);
    const end = new Date(`${to}T00:00`);
    end.setDate(end.getDate() + 1);
    end.setTime(end.getTime() - 1);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
      this.ok.set(false);
      this.message.set(this.t('admin.retention.rangeInverted'));
      return;
    }
    if (!confirm(this.t('admin.retention.confirmRange', { label: d.label, from: this.fmtDay(from), to: this.fmtDay(to) }))) return;

    this.busy.set(d.key);
    this.busyAction.set('range');
    this.api.purgeRange({
      domain: d.key,
      fromUtc: start.toISOString(),
      toUtc: end.toISOString(),
    }).subscribe({
      next: r => { this.busy.set(null); this.busyAction.set(null); this.succeed(this.t('admin.retention.cleared', { n: this.fmtNum(r.deletedCount), label: d.label, from: this.fmtDay(from), to: this.fmtDay(to) })); this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(null); this.busyAction.set(null); this.fail(err, this.t('admin.retention.clearFailed')); },
    });
  }

  private succeed(msg: string): void { this.ok.set(true); this.message.set(msg); }
  private fail(err: HttpErrorResponse, fallback: string): void {
    this.ok.set(false);
    this.message.set(typeof err.error?.error === 'string' ? err.error.error : fallback);
  }
}
