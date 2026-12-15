import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuditService } from '../../core/services/audit.service';
import { I18nService } from '../../core/services/i18n.service';
import { AuditEntry, AuditQuery } from '../../core/models/audit.models';

/** How an event is presented: the translation key of its plain-language name and the tone it reads in. */
interface EventStyle {
  labelKey: string;
  tone: 'neutral' | 'ok' | 'warn' | 'danger';
}

/**
 * Plain-language names for the event keys, so the trail is readable by whoever is on call rather
 * than only by someone who knows the constants. An unlisted key falls back to its raw name — new
 * events show up in the viewer immediately, just less prettily, which beats being invisible.
 */
const EVENT_STYLES: Record<string, EventStyle> = {
  'login.password.success': { labelKey: 'admin.audit.event.signedIn', tone: 'ok' },
  'login.password.failed': { labelKey: 'admin.audit.event.signInFailed', tone: 'warn' },
  'login.locked_out': { labelKey: 'admin.audit.event.lockedOut', tone: 'danger' },
  'login.social.success': { labelKey: 'admin.audit.event.socialSignedIn', tone: 'ok' },
  'login.social.failed': { labelKey: 'admin.audit.event.socialFailed', tone: 'warn' },
  'login.social.blocked': { labelKey: 'admin.audit.event.socialBlocked', tone: 'danger' },
  '2fa.success': { labelKey: 'admin.audit.event.secondFactorPassed', tone: 'ok' },
  '2fa.failed': { labelKey: 'admin.audit.event.secondFactorFailed', tone: 'warn' },
  '2fa.enrolled': { labelKey: 'admin.audit.event.authenticatorEnrolled', tone: 'neutral' },
  '2fa.disabled': { labelKey: 'admin.audit.event.twoFactorDisabled', tone: 'danger' },
  '2fa.backup_code.used': { labelKey: 'admin.audit.event.backupCodeUsed', tone: 'warn' },
  '2fa.reenroll.blocked': { labelKey: 'admin.audit.event.reenrollBlocked', tone: 'danger' },
  'token.refreshed': { labelKey: 'admin.audit.event.sessionRefreshed', tone: 'neutral' },
  'token.reuse_detected': { labelKey: 'admin.audit.event.tokenReused', tone: 'danger' },
  'password.changed': { labelKey: 'admin.audit.event.passwordChanged', tone: 'neutral' },
  logout: { labelKey: 'admin.audit.event.signedOut', tone: 'neutral' },
  'admin.user.created': { labelKey: 'admin.audit.event.userCreated', tone: 'neutral' },
  'admin.user.updated': { labelKey: 'admin.audit.event.userUpdated', tone: 'neutral' },
  'admin.user.deleted': { labelKey: 'admin.audit.event.userDeleted', tone: 'danger' },
  'admin.user.password_reset': { labelKey: 'admin.audit.event.adminPasswordReset', tone: 'warn' },
  'admin.role.changed': { labelKey: 'admin.audit.event.roleChanged', tone: 'warn' },
  'admin.group.changed': { labelKey: 'admin.audit.event.groupChanged', tone: 'neutral' },
  'admin.grant.changed': { labelKey: 'admin.audit.event.membershipChanged', tone: 'warn' },
  'admin.settings.changed': { labelKey: 'admin.audit.event.settingsChanged', tone: 'warn' },
  'admin.console.write': { labelKey: 'admin.audit.event.consoleWrite', tone: 'danger' },
  'admin.backup.created': { labelKey: 'admin.audit.event.backupCreated', tone: 'neutral' },
  'admin.retention.purge': { labelKey: 'admin.audit.event.retentionPurge', tone: 'neutral' },
};

const PAGE_SIZE = 50;

/**
 * The audit trail: sign-ins, second factors, token reuse, and administrative actions in one
 * timeline, newest first.
 *
 * <para>Read-only by construction — there is no endpoint behind this screen that edits or deletes a
 * row, because an audit log an administrator can quietly edit is not one. Ageing rows out is the
 * retention sweep's job.</para>
 */
@Component({
  selector: 'app-audit',
  imports: [FormsModule],
  template: `
    <div class="stack page">
      <header class="page-head">
        <div>
          <h1 class="page-title">{{ t('admin.nav.audit') }}</h1>
          <p class="subtitle">{{ t('admin.audit.subtitle') }}</p>
        </div>
        <span class="row">
          <button class="btn-secondary" [class.btn-spin]="exporting()" type="button" (click)="exportCsv()" [disabled]="exporting() || loading()">
            {{ exporting() ? t('admin.audit.exporting') : t('admin.audit.exportCsv') }}
          </button>
          <button class="btn-secondary" [class.btn-spin]="loading()" type="button" (click)="reload()" [disabled]="loading()">
            {{ loading() ? t('common.state.loading') : t('common.actions.refresh') }}
          </button>
        </span>
      </header>

      <form class="card filters" role="search" [attr.aria-label]="t('admin.audit.filterAria')" (submit)="$event.preventDefault()">
        <div class="field grow">
          <label class="field-label" for="audit-q">{{ t('common.actions.search') }}</label>
          <input id="audit-q" class="input" type="search" [placeholder]="t('admin.audit.searchPlaceholder')" name="q"
                 [ngModel]="search()" (ngModelChange)="onSearch($event)" />
        </div>

        <div class="field">
          <label class="field-label" for="audit-event">{{ t('admin.audit.event') }}</label>
          <select id="audit-event" class="input" name="event" [ngModel]="eventFilter()" (ngModelChange)="setEvent($event)">
            <option value="">{{ t('admin.audit.allEvents') }}</option>
            <option value="admin.">— {{ t('admin.audit.adminOnly') }} —</option>
            @for (name of knownEvents(); track name) {
              <option [value]="name">{{ eventLabel(name) }}</option>
            }
          </select>
        </div>

        <div class="field">
          <label class="field-label" for="audit-outcome">{{ t('admin.audit.outcome') }}</label>
          <select id="audit-outcome" class="input" name="outcome" [ngModel]="outcome()" (ngModelChange)="setOutcome($event)">
            <option value="">{{ t('admin.audit.any') }}</option>
            <option value="true">{{ t('admin.audit.succeeded') }}</option>
            <option value="false">{{ t('admin.audit.failed') }}</option>
          </select>
        </div>

        <div class="field">
          <label class="field-label" for="audit-from">{{ t('common.label.from') }}</label>
          <input id="audit-from" class="input" type="date" name="from" [max]="to() || null" [ngModel]="from()" (ngModelChange)="setFrom($event)" />
        </div>

        <div class="field">
          <label class="field-label" for="audit-to">{{ t('common.label.to') }}</label>
          <input id="audit-to" class="input" type="date" name="to" [min]="from() || null" [ngModel]="to()" (ngModelChange)="setTo($event)" />
        </div>

        @if (hasFilters()) {
          <button class="btn-ghost clear" type="button" (click)="clearFilters()">{{ t('common.actions.clearFilters') }}</button>
        }
      </form>

      @if (error(); as message) {
        <div class="banner" role="alert">
          <span class="grow">{{ t(message) }}</span>
          <button class="btn-secondary btn-sm" type="button" (click)="reload()" [disabled]="loading()">{{ t('common.actions.retry') }}</button>
        </div>
      }

      <p class="sr-only" aria-live="polite">{{ loading() ? t('admin.audit.loading') : (total() ? t('admin.audit.showing', { range: rangeLabel() }) : '') }}</p>

      <div class="card card-flush">
        <div class="table-scroll" tabindex="0" [attr.aria-label]="t('admin.audit.entriesAria')">
          <table class="tbl" [attr.aria-busy]="loading()" [class.refreshing]="loading() && entries().length">
            <thead>
              <tr>
                <th scope="col">{{ t('admin.audit.col.when') }}</th>
                <th scope="col">{{ t('admin.audit.event') }}</th>
                <th scope="col">{{ t('admin.audit.col.actor') }}</th>
                <th scope="col">{{ t('admin.audit.col.target') }}</th>
                <th scope="col">{{ t('common.actions.details') }}</th>
                <th scope="col">{{ t('admin.audit.col.ip') }}</th>
              </tr>
            </thead>
            <tbody>
              @for (row of entries(); track row.id) {
                <tr [class.failed]="!row.success">
                  <td class="when" [title]="row.timestamp">{{ fmtDate(row.timestamp) }}</td>
                  <td>
                    <span class="status" [class]="toneClass(row)" [title]="row.event">
                      {{ eventLabel(row.event) }}
                    </span>
                    @if (!row.success) { <span class="sr-only"> ({{ t('admin.audit.failedLower') }})</span> }
                  </td>
                  <td class="truncate actor" [title]="row.actor">{{ row.actor }}</td>
                  <td class="truncate faint target" [title]="row.target || ''">{{ row.target || '—' }}</td>
                  <td class="details">{{ row.details || '—' }}</td>
                  <td class="faint mono">{{ row.ipAddress || '—' }}</td>
                </tr>
              } @empty {
                @if (loading()) {
                  @for (i of skeletonRows; track i) {
                    <tr aria-hidden="true">
                      <td><span class="skeleton bar w70"></span></td>
                      <td><span class="skeleton bar w60"></span></td>
                      <td><span class="skeleton bar w80"></span></td>
                      <td><span class="skeleton bar w50"></span></td>
                      <td><span class="skeleton bar w90"></span></td>
                      <td><span class="skeleton bar w60"></span></td>
                    </tr>
                  }
                } @else {
                  <tr>
                    <td colspan="6">
                      <div class="empty">
                        <strong>{{ error() ? t('admin.audit.noEntries') : (hasFilters() ? t('admin.audit.noMatch') : t('admin.audit.nothingYet')) }}</strong>
                        @if (hasFilters()) { <button class="btn-secondary btn-sm" type="button" (click)="clearFilters()">{{ t('common.actions.clearFilters') }}</button> }
                      </div>
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>
      </div>

      @if (total() > 0) {
        <nav class="pager" [attr.aria-label]="t('admin.audit.pagesAria')">
          <span class="hint">{{ rangeLabel() }} · {{ t('admin.audit.pageOf', { page: fmtNum(pageNumber()), count: fmtNum(pageCount()) }) }}</span>
          <span class="row">
            <button class="btn-secondary btn-sm" type="button" (click)="page(-1)" [disabled]="skip() === 0 || loading()">
              ← {{ t('admin.audit.newer') }}
            </button>
            <button class="btn-secondary btn-sm" type="button" (click)="page(1)" [disabled]="!hasMore() || loading()">
              {{ t('admin.audit.older') }} →
            </button>
          </span>
        </nav>
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .page { gap: var(--space-4); }
    .page-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
    .subtitle { margin: var(--space-1) 0 0; max-width: 70ch; }
    .filters { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-3); }
    .filters .field { min-width: 9rem; flex: 1 1 9rem; }
    .filters .field.grow { flex: 2 1 14rem; min-width: 14rem; }
    .filters .clear { flex: none; }
    .table-scroll { max-height: min(70vh, 48rem); overflow: auto; }
    .table-scroll:focus-visible { outline-offset: -2px; }
    .tbl th { position: sticky; top: 0; z-index: 1; }
    .tbl.refreshing tbody { opacity: 0.55; transition: opacity var(--transition); }
    .when { white-space: nowrap; color: var(--muted); font-variant-numeric: tabular-nums; }
    .actor, .target { max-width: 14rem; }
    .details { max-width: 26rem; min-width: 12rem; }
    .mono { font-family: var(--font-mono); font-size: var(--text-xs); white-space: nowrap; }
    tr.failed td:first-child { box-shadow: inset 3px 0 0 var(--danger); }
    td .status { font-weight: 600; white-space: nowrap; }
    .skeleton.bar { display: block; height: 0.8rem; }
    .w50 { width: 50%; } .w60 { width: 60%; } .w70 { width: 70%; } .w80 { width: 80%; } .w90 { width: 90%; }
    .pager { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); padding: 0 var(--space-1); }
    @media (max-width: 560px) { .filters .field, .filters .field.grow { flex: 1 1 100%; min-width: 0; } }
  `],
})
export class AuditComponent {
  private api = inject(AuditService);
  readonly i18n = inject(I18nService);

  readonly entries = signal<AuditEntry[]>([]);
  readonly total = signal(0);
  readonly skip = signal(0);
  readonly loading = signal(false);
  readonly exporting = signal(false);
  /** Translation key of the load failure, so it re-renders if the language changes. */
  readonly error = signal<string | null>(null);
  readonly knownEvents = signal<string[]>([]);

  readonly search = signal('');
  readonly eventFilter = signal('');
  readonly outcome = signal('');
  readonly from = signal('');
  readonly to = signal('');

  readonly hasFilters = computed(() =>
    !!(this.search() || this.eventFilter() || this.outcome() || this.from() || this.to()));

  readonly hasMore = computed(() => this.skip() + PAGE_SIZE < this.total());
  readonly pageNumber = computed(() => Math.floor(this.skip() / PAGE_SIZE) + 1);
  readonly pageCount = computed(() => Math.max(1, Math.ceil(this.total() / PAGE_SIZE)));
  /** Placeholder rows shown in the table body during the first load, so the layout doesn't jump. */
  readonly skeletonRows = [1, 2, 3, 4, 5, 6];

  readonly rangeLabel = computed(() => {
    const first = this.total() === 0 ? 0 : this.skip() + 1;
    const last = Math.min(this.skip() + this.entries().length, this.total());
    return this.t('admin.audit.range', { first: this.fmtNum(first), last: this.fmtNum(last), total: this.fmtNum(this.total()) });
  });

  private searchTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.searchTimer));
    this.reload();
    this.api.events().subscribe({
      next: names => this.knownEvents.set(names),
      // A missing filter list is a degraded screen, not a broken one — the table still loads.
      error: () => this.knownEvents.set([]),
    });
  }

  reload(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api
      .list({ ...this.filterQuery(), skip: this.skip(), take: PAGE_SIZE })
      .subscribe({
        next: page => {
          this.entries.set(page.items);
          this.total.set(page.total);
          this.loading.set(false);
        },
        error: () => {
          this.error.set('admin.audit.loadFailed');
          this.entries.set([]);
          this.loading.set(false);
        },
      });
  }

  /** Downloads the currently filtered trail as CSV. The file holds personal data (emails, IPs), so
   *  it goes straight to the browser's download and is never logged or kept in component state. */
  exportCsv(): void {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.error.set(null);
    this.api.exportCsv(this.filterQuery()).subscribe({
      next: blob => {
        this.exporting.set(false);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        // Revoke on the next tick so the browser has started the download before the URL dies.
        setTimeout(() => URL.revokeObjectURL(url));
      },
      error: () => {
        this.exporting.set(false);
        this.error.set('admin.audit.exportFailed');
      },
    });
  }

  /** Typing re-queries the server, so it is debounced; every other filter applies immediately. */
  onSearch(value: string): void {
    this.search.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.applyFilter(), 300);
  }

  setEvent(value: string): void { this.eventFilter.set(value); this.applyFilter(); }
  setOutcome(value: string): void { this.outcome.set(value); this.applyFilter(); }
  setFrom(value: string): void { this.from.set(value); this.applyFilter(); }
  setTo(value: string): void { this.to.set(value); this.applyFilter(); }

  clearFilters(): void {
    this.search.set('');
    this.eventFilter.set('');
    this.outcome.set('');
    this.from.set('');
    this.to.set('');
    this.applyFilter();
  }

  page(direction: 1 | -1): void {
    this.skip.update(current => Math.max(0, current + direction * PAGE_SIZE));
    this.reload();
  }

  styleFor(event: string): EventStyle {
    return EVENT_STYLES[event] ?? { labelKey: '', tone: 'neutral' };
  }

  /** The event's name in the active language; an unlisted event shows its raw key. */
  eventLabel(event: string): string {
    const key = EVENT_STYLES[event]?.labelKey;
    return key ? this.t(key) : event;
  }

  t(key: string, params?: Record<string, string | number>): string { return this.i18n.t(key, params); }

  private intlLocale(): string { return this.i18n.locale() === 'hi' ? 'hi-IN' : 'en-IN'; }

  fmtNum(n: number): string { return new Intl.NumberFormat(this.intlLocale()).format(n); }

  fmtDate(value: string): string {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? value : new Intl.DateTimeFormat(this.intlLocale(), { dateStyle: 'medium', timeStyle: 'medium' }).format(d);
  }

  /** A failed event reads as a failure whatever its usual tone — the outcome outranks the label. */
  toneClass(row: AuditEntry): string {
    return row.success ? this.styleFor(row.event).tone : 'down';
  }

  /** The active filters, shared by the list and the export so both describe the same rows. */
  private filterQuery(): AuditQuery {
    return {
      event: this.eventFilter() || undefined,
      q: this.search().trim() || undefined,
      success: this.outcome() === '' ? undefined : this.outcome() === 'true',
      // A date input gives a local calendar day. 'YYYY-MM-DD' alone parses as UTC midnight, so the
      // time suffix forces local midnight. `to` is exclusive server-side, so the picked day is
      // included by asking for everything before the following local midnight (setDate is DST-safe).
      from: this.from() ? new Date(`${this.from()}T00:00`).toISOString() : undefined,
      to: this.to() ? AuditComponent.nextLocalMidnight(this.to()).toISOString() : undefined,
    };
  }

  private static nextLocalMidnight(day: string): Date {
    const d = new Date(`${day}T00:00`);
    d.setDate(d.getDate() + 1);
    return d;
  }

  /** Any filter change returns to the first page: staying on page 4 of a different result set is a bug. */
  private applyFilter(): void {
    this.skip.set(0);
    this.reload();
  }
}
