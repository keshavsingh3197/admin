import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuditService } from '../../core/services/audit.service';
import { AuditEntry } from '../../core/models/audit.models';

/** How an event is presented: a plain-English name and the tone it should read in. */
interface EventStyle {
  label: string;
  tone: 'neutral' | 'ok' | 'warn' | 'danger';
}

/**
 * Plain-English names for the event keys, so the trail is readable by whoever is on call rather
 * than only by someone who knows the constants. An unlisted key falls back to its raw name — new
 * events show up in the viewer immediately, just less prettily, which beats being invisible.
 */
const EVENT_STYLES: Record<string, EventStyle> = {
  'login.password.success': { label: 'Signed in', tone: 'ok' },
  'login.password.failed': { label: 'Failed sign-in', tone: 'warn' },
  'login.locked_out': { label: 'Account locked out', tone: 'danger' },
  'login.social.success': { label: 'Signed in (social)', tone: 'ok' },
  'login.social.failed': { label: 'Failed social sign-in', tone: 'warn' },
  'login.social.blocked': { label: 'Social sign-in blocked', tone: 'danger' },
  '2fa.success': { label: 'Second factor passed', tone: 'ok' },
  '2fa.failed': { label: 'Second factor failed', tone: 'warn' },
  '2fa.enrolled': { label: 'Authenticator enrolled', tone: 'neutral' },
  '2fa.disabled': { label: 'Two-factor disabled', tone: 'danger' },
  '2fa.backup_code.used': { label: 'Backup code used', tone: 'warn' },
  '2fa.reenroll.blocked': { label: 'Re-enrollment blocked', tone: 'danger' },
  'token.refreshed': { label: 'Session refreshed', tone: 'neutral' },
  'token.reuse_detected': { label: 'Refresh token reused', tone: 'danger' },
  'password.changed': { label: 'Password changed', tone: 'neutral' },
  logout: { label: 'Signed out', tone: 'neutral' },
  'admin.user.created': { label: 'User created', tone: 'neutral' },
  'admin.user.updated': { label: 'User updated', tone: 'neutral' },
  'admin.user.deleted': { label: 'User deleted', tone: 'danger' },
  'admin.user.password_reset': { label: 'Password reset by admin', tone: 'warn' },
  'admin.role.changed': { label: 'Role changed', tone: 'warn' },
  'admin.group.changed': { label: 'Group changed', tone: 'neutral' },
  'admin.grant.changed': { label: 'Membership changed', tone: 'warn' },
  'admin.settings.changed': { label: 'Settings changed', tone: 'warn' },
  'admin.console.write': { label: 'Database console write', tone: 'danger' },
  'admin.backup.created': { label: 'Backup created', tone: 'neutral' },
  'admin.retention.purge': { label: 'Retention purge', tone: 'neutral' },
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
  imports: [FormsModule, DatePipe],
  template: `
    <div class="stack page">
      <header class="page-head">
        <div>
          <h1 class="page-title">Audit log</h1>
          <p class="subtitle">Sign-ins, second factors, token reuse and administrative actions — newest first. Read-only.</p>
        </div>
        <button class="btn-secondary" [class.btn-spin]="loading()" type="button" (click)="reload()" [disabled]="loading()">
          {{ loading() ? 'Loading…' : 'Refresh' }}
        </button>
      </header>

      <form class="card filters" role="search" aria-label="Filter the audit log" (submit)="$event.preventDefault()">
        <div class="field grow">
          <label class="field-label" for="audit-q">Search</label>
          <input id="audit-q" class="input" type="search" placeholder="Email, target, or IP address" name="q"
                 [ngModel]="search()" (ngModelChange)="onSearch($event)" />
        </div>

        <div class="field">
          <label class="field-label" for="audit-event">Event</label>
          <select id="audit-event" class="input" name="event" [ngModel]="eventFilter()" (ngModelChange)="setEvent($event)">
            <option value="">All events</option>
            <option value="admin.">— Administrative actions only —</option>
            @for (name of knownEvents(); track name) {
              <option [value]="name">{{ styleFor(name).label }}</option>
            }
          </select>
        </div>

        <div class="field">
          <label class="field-label" for="audit-outcome">Outcome</label>
          <select id="audit-outcome" class="input" name="outcome" [ngModel]="outcome()" (ngModelChange)="setOutcome($event)">
            <option value="">Any</option>
            <option value="true">Succeeded</option>
            <option value="false">Failed</option>
          </select>
        </div>

        <div class="field">
          <label class="field-label" for="audit-from">From</label>
          <input id="audit-from" class="input" type="date" name="from" [max]="to() || null" [ngModel]="from()" (ngModelChange)="setFrom($event)" />
        </div>

        <div class="field">
          <label class="field-label" for="audit-to">To</label>
          <input id="audit-to" class="input" type="date" name="to" [min]="from() || null" [ngModel]="to()" (ngModelChange)="setTo($event)" />
        </div>

        @if (hasFilters()) {
          <button class="btn-ghost clear" type="button" (click)="clearFilters()">Clear filters</button>
        }
      </form>

      @if (error(); as message) {
        <div class="banner" role="alert">
          <span class="grow">{{ message }}</span>
          <button class="btn-secondary btn-sm" type="button" (click)="reload()" [disabled]="loading()">Try again</button>
        </div>
      }

      <p class="sr-only" aria-live="polite">{{ loading() ? 'Loading audit entries…' : (total() ? 'Showing ' + rangeLabel() + ' entries.' : '') }}</p>

      <div class="card card-flush">
        <div class="table-scroll" tabindex="0" aria-label="Audit entries">
          <table class="tbl" [attr.aria-busy]="loading()" [class.refreshing]="loading() && entries().length">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Event</th>
                <th scope="col">Actor</th>
                <th scope="col">Target</th>
                <th scope="col">Details</th>
                <th scope="col">IP</th>
              </tr>
            </thead>
            <tbody>
              @for (row of entries(); track row.id) {
                <tr [class.failed]="!row.success">
                  <td class="when" [title]="row.timestamp">{{ row.timestamp | date: 'medium' }}</td>
                  <td>
                    <span class="status" [class]="toneClass(row)" [title]="row.event">
                      {{ styleFor(row.event).label }}
                    </span>
                    @if (!row.success) { <span class="sr-only"> (failed)</span> }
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
                        <strong>{{ error() ? 'No entries to show.' : (hasFilters() ? 'Nothing matches these filters.' : 'Nothing recorded yet.') }}</strong>
                        @if (hasFilters()) { <button class="btn-secondary btn-sm" type="button" (click)="clearFilters()">Clear filters</button> }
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
        <nav class="pager" aria-label="Audit log pages">
          <span class="hint">{{ rangeLabel() }} · Page {{ pageNumber() }} of {{ pageCount() }}</span>
          <span class="row">
            <button class="btn-secondary btn-sm" type="button" (click)="page(-1)" [disabled]="skip() === 0 || loading()">
              ← Newer
            </button>
            <button class="btn-secondary btn-sm" type="button" (click)="page(1)" [disabled]="!hasMore() || loading()">
              Older →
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

  readonly entries = signal<AuditEntry[]>([]);
  readonly total = signal(0);
  readonly skip = signal(0);
  readonly loading = signal(false);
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
    return `${first}–${last} of ${this.total()}`;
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
      .list({
        event: this.eventFilter() || undefined,
        q: this.search().trim() || undefined,
        success: this.outcome() === '' ? undefined : this.outcome() === 'true',
        // A date input gives a local calendar day; `to` is exclusive server-side, so the day the
        // user picked is included by asking for everything before the following midnight.
        from: this.from() ? new Date(this.from()).toISOString() : undefined,
        to: this.to() ? new Date(new Date(this.to()).getTime() + 86_400_000).toISOString() : undefined,
        skip: this.skip(),
        take: PAGE_SIZE,
      })
      .subscribe({
        next: page => {
          this.entries.set(page.items);
          this.total.set(page.total);
          this.loading.set(false);
        },
        error: () => {
          this.error.set('The audit log could not be loaded.');
          this.entries.set([]);
          this.loading.set(false);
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
    return EVENT_STYLES[event] ?? { label: event, tone: 'neutral' };
  }

  /** A failed event reads as a failure whatever its usual tone — the outcome outranks the label. */
  toneClass(row: AuditEntry): string {
    return row.success ? this.styleFor(row.event).tone : 'down';
  }

  /** Any filter change returns to the first page: staying on page 4 of a different result set is a bug. */
  private applyFilter(): void {
    this.skip.set(0);
    this.reload();
  }
}
