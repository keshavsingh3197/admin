import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  AccountRequest,
  AccountRequestStatus,
  AccountRequestsService,
} from '../../core/services/account-requests.service';
import { LoadingStateComponent } from '../../shared/loading-state.component';

/**
 * The approval queue.
 *
 * Approving is the only thing in the system that turns a stranger into a user, so it is deliberately
 * a deliberate act: one row, one decision, with the applicant's own words in front of you. The role
 * defaults to Viewer — enough to sign in and comment, nothing more — and anything beyond that has to
 * be chosen on purpose.
 */
@Component({
  selector: 'app-account-requests',
  imports: [CommonModule, FormsModule, LoadingStateComponent],
  template: `
    <section class="page">
      <header class="page-header">
        <div>
          <h1>Account requests</h1>
          <p class="page-desc">People asking for access. Nobody can sign in until you approve them.</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn" [class.btn-spin]="loading()" (click)="reload()" [disabled]="loading()"
                  [attr.aria-busy]="loading()">
            @if (!loading()) { <span aria-hidden="true">↻</span> }
            Refresh
          </button>
        </div>
      </header>

      <div class="toolbar">
        <div class="segmented" role="group" aria-label="Filter by status">
          @for (tab of tabs; track tab.value) {
            <button type="button" [attr.aria-pressed]="filter() === tab.value" (click)="setFilter(tab.value)">
              {{ tab.label }}
              @if (tab.value === 'Pending' && pendingCount() > 0) {
                <span class="count-pill" [attr.aria-label]="pendingCount() + ' pending'">{{ pendingCount() }}</span>
              }
            </button>
          }
        </div>
        @if (!loading() && !loadError() && requests().length) {
          <span class="hint result-count">{{ requests().length }} {{ requests().length === 1 ? 'request' : 'requests' }}</span>
        }
      </div>

      <!-- Outcome of the last approve/reject, announced politely and tinted by result. -->
      <div class="notice-slot" role="status" aria-live="polite">
        @if (message()) {
          <div class="banner" [class.ok]="messageOk()">
            <span aria-hidden="true">{{ messageOk() ? '✓' : '⚠' }}</span>
            <span class="grow">{{ message() }}</span>
            <button type="button" class="banner-x" (click)="message.set(null)" aria-label="Dismiss message">✕</button>
          </div>
        }
      </div>

      @if (loading() && !requests().length) {
        <app-loading-state mode="list" [count]="4" title="Loading account requests…" />
      } @else if (loadError()) {
        <div class="error-state" role="alert">
          <span class="state-icon" aria-hidden="true">⚠️</span>
          <p class="state-title">Couldn't load account requests</p>
          <p>Check your connection, then try again.</p>
          <button type="button" class="btn-secondary" (click)="reload()">Try again</button>
        </div>
      } @else if (!requests().length) {
        <div class="empty-state">
          <span class="state-icon" aria-hidden="true">{{ filter() === 'Pending' ? '✅' : '📭' }}</span>
          <p class="state-title">{{ emptyTitle() }}</p>
          @if (filter() === 'Pending') { <p>New requests will appear here for you to review.</p> }
        </div>
      } @else {
        <ul class="request-list" [attr.aria-busy]="loading()">
          @for (r of requests(); track r.id) {
            <li class="request-row" [class.is-pending]="r.status === 'Pending'">
              <div class="request-main">
                <div class="who">
                  <strong class="name">{{ r.displayName }}</strong>
                  <span class="status dot" [class.warn]="r.status === 'Pending'" [class.ok]="r.status === 'Approved'"
                        [class.danger]="r.status === 'Rejected'">{{ r.status }}</span>
                </div>
                <a class="email" [href]="'mailto:' + r.email">{{ r.email }}</a>
                @if (r.reason) {
                  <blockquote class="reason">{{ r.reason }}</blockquote>
                }
                <small class="meta">Requested {{ r.createdAt | date: 'medium' }}</small>
                @if (r.decidedAt) {
                  <small class="meta">
                    {{ r.status }} {{ r.decidedAt | date: 'medium' }}
                    @if (r.decisionNote) { — {{ r.decisionNote }} }
                  </small>
                }
              </div>

              @if (r.status === 'Pending') {
                <div class="request-actions">
                  <div class="role-pick">
                    <label class="field-label" [for]="'role-' + r.id">Role</label>
                    <select [id]="'role-' + r.id" [(ngModel)]="roleChoice[r.id]" [disabled]="deciding() === r.id"
                            [attr.aria-label]="'Role for ' + r.displayName">
                      <option value="Viewer">Viewer</option>
                      <option value="Editor">Editor</option>
                      <option value="Admin">Admin</option>
                    </select>
                  </div>
                  <button type="button" class="btn-success" [class.btn-spin]="deciding() === r.id && decidingAction() === 'approve'"
                          [disabled]="deciding() === r.id" [attr.aria-label]="'Approve ' + r.displayName"
                          (click)="approve(r)">Approve</button>
                  <button type="button" class="btn-danger-outline" [class.btn-spin]="deciding() === r.id && decidingAction() === 'reject'"
                          [disabled]="deciding() === r.id" [attr.aria-label]="'Reject ' + r.displayName"
                          (click)="reject(r)">Reject</button>
                </div>
              }
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: [`
    .toolbar { justify-content: space-between; }
    .notice-slot:empty { display: none; }
    .notice-slot { margin-bottom: var(--space-4); }
    .banner-x {
      display: inline-grid; place-items: center; width: 1.75rem; height: 1.75rem; padding: 0;
      border: 0; border-radius: var(--radius-sm); background: transparent; color: inherit; cursor: pointer;
    }
    .banner-x:hover { background: color-mix(in srgb, currentColor 12%, transparent); }

    .request-list { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-3); }
    .request-list[aria-busy='true'] { opacity: 0.6; transition: opacity var(--transition); }
    .request-row {
      display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-4);
      padding: var(--space-4) var(--space-5); border: 1px solid var(--border); border-radius: var(--radius-lg);
      background: var(--surface); box-shadow: var(--shadow-sm); flex-wrap: wrap;
    }
    .request-row.is-pending { border-left: 3px solid var(--warning); }
    .request-main { display: flex; flex-direction: column; gap: var(--space-1); min-width: min(16rem, 100%); flex: 1; }
    .who { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); }
    .name { color: var(--text-strong); font-size: var(--text-md); }
    .email { font-size: var(--text-sm); color: var(--muted); width: fit-content; overflow-wrap: anywhere; }
    .email:hover { color: var(--brand); }
    .reason {
      margin: var(--space-2) 0; padding: var(--space-2) var(--space-3);
      border-left: 3px solid var(--border-strong); border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
      background: var(--surface-2); color: var(--text);
      font-size: var(--text-base); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere;
    }
    .meta { color: var(--muted); font-size: var(--text-xs); }

    .request-actions { display: flex; align-items: flex-end; gap: var(--space-2); flex-wrap: wrap; }
    .role-pick { display: grid; }
    .role-pick select { width: auto; min-width: 7.5rem; }

    @media (max-width: 640px) {
      .request-row { padding: var(--space-4); }
      .request-actions { width: 100%; }
      .request-actions > button { flex: 1 1 auto; }
      .role-pick { flex: 1 1 100%; }
      .role-pick select { width: 100%; }
    }
  `]
})
export class AccountRequestsComponent implements OnInit {
  readonly tabs: { label: string; value: AccountRequestStatus | 'All' }[] = [
    { label: 'Pending', value: 'Pending' },
    { label: 'Approved', value: 'Approved' },
    { label: 'Rejected', value: 'Rejected' },
    { label: 'All', value: 'All' },
  ];

  readonly filter = signal<AccountRequestStatus | 'All'>('Pending');
  readonly requests = signal<AccountRequest[]>([]);
  readonly loading = signal(false);
  readonly deciding = signal<string | null>(null);
  /** Which button on the deciding row is working, so only that one spins. */
  readonly decidingAction = signal<'approve' | 'reject' | null>(null);
  readonly message = signal<string | null>(null);
  /** Whether `message` reports a success (green) or a failure (red). */
  readonly messageOk = signal(false);
  /** The list itself failed to load — distinct from an action failing on a loaded list. */
  readonly loadError = signal(false);

  readonly emptyTitle = computed(() => {
    switch (this.filter()) {
      case 'Pending': return 'No pending requests — you are all caught up.';
      case 'Approved': return 'No approved requests yet.';
      case 'Rejected': return 'No rejected requests.';
      default: return 'No account requests yet.';
    }
  });

  /** Role chosen per row, so approving several in a row does not carry one choice into the next. */
  roleChoice: Record<string, string> = {};

  readonly pendingCount = computed(() =>
    this.requests().filter(r => r.status === 'Pending').length);

  private readonly api = inject(AccountRequestsService);

  ngOnInit(): void {
    this.reload();
  }

  setFilter(value: AccountRequestStatus | 'All'): void {
    if (value === this.filter() && !this.loadError()) return;
    this.filter.set(value);
    // Clear the old filter's rows so the skeleton shows instead of stale rows under the new tab.
    this.requests.set([]);
    this.reload();
  }

  /** @param keepMessage true after an approve/reject, so the outcome stays visible across the refresh. */
  reload(keepMessage = false): void {
    this.loading.set(true);
    this.loadError.set(false);
    if (!keepMessage) this.message.set(null);
    const status = this.filter();

    this.api.list(status === 'All' ? undefined : status).subscribe({
      next: rows => {
        // A late response for a filter the user has already left must not overwrite the new list.
        if (status !== this.filter()) return;
        this.requests.set(rows);
        for (const r of rows) this.roleChoice[r.id] ??= 'Viewer';
        this.loading.set(false);
      },
      error: () => {
        if (status !== this.filter()) return;
        this.requests.set([]);
        this.loadError.set(true);
        this.loading.set(false);
      },
    });
  }

  private report(ok: boolean, text: string): void {
    this.messageOk.set(ok);
    this.message.set(text);
  }

  approve(r: AccountRequest): void {
    const role = this.roleChoice[r.id] || 'Viewer';
    if (!confirm(`Create an account for ${r.displayName} (${r.email}) with the ${role} role?`)) return;

    const note = prompt('Note for the record (optional)') ?? undefined;
    this.deciding.set(r.id);
    this.decidingAction.set('approve');

    this.api.approve(r.id, [role], note).subscribe({
      next: () => {
        this.deciding.set(null);
        this.decidingAction.set(null);
        this.report(true, `${r.displayName} can now sign in as ${role}.`);
        this.reload(true);
      },
      error: err => {
        this.deciding.set(null);
        this.decidingAction.set(null);
        this.report(false, typeof err?.error?.error === 'string' ? err.error.error : 'Could not approve that request.');
      },
    });
  }

  reject(r: AccountRequest): void {
    if (!confirm(`Reject the request from ${r.displayName}?`)) return;

    const note = prompt('Reason (optional, for the record)') ?? undefined;
    this.deciding.set(r.id);
    this.decidingAction.set('reject');

    this.api.reject(r.id, note).subscribe({
      next: () => {
        this.deciding.set(null);
        this.decidingAction.set(null);
        this.report(true, `Request from ${r.displayName} rejected.`);
        this.reload(true);
      },
      error: () => {
        this.deciding.set(null);
        this.decidingAction.set(null);
        this.report(false, 'Could not reject that request.');
      },
    });
  }
}
