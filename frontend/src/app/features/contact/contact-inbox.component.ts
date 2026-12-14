import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ContactInboxService } from '../../core/services/contact.service';
import { ContactStatus, ContactSubmission } from '../../core/models/contact.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';

const FILTERS: { key: ContactStatus | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'new', label: 'Unread' },
  { key: 'replied', label: 'Replied' },
  { key: 'spam', label: 'Spam' },
  { key: 'archived', label: 'Archived' },
];

/**
 * Messages sent through the portfolio's "Contact me" form, and the reply thread for each one.
 *
 * Replies are recorded here but sent from your own mail client: the API has no outbound mail path, so
 * the panel gives you a pre-filled mail link and then tracks whether you confirmed sending it. That's
 * deliberately honest — a "sent" tick that only meant "saved" would be worse than none.
 */
@Component({
  selector: 'app-contact-inbox',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, LoadingStateComponent],
  template: `
    <div class="page">
      <header class="head">
        <div>
          <h1 class="page-title">Contact inbox</h1>
          <p class="subtitle">Messages from the portfolio contact form.
            @if (summaryUnread() > 0) { <strong class="unread-count">{{ summaryUnread() }} unread</strong> }
          </p>
        </div>
        <div class="tabs" role="group" aria-label="Filter messages">
          @for (f of filters; track f.key) {
            <button type="button" class="tab" [class.on]="filter() === f.key" [attr.aria-pressed]="filter() === f.key"
                    (click)="setFilter(f.key)">{{ f.label }}</button>
          }
        </div>
      </header>

      @if (error(); as msg) {
        <div class="banner" role="alert">
          <span class="grow">⚠️ {{ msg }}</span>
          @if (loadFailed()) { <button type="button" class="btn-sm btn-secondary" (click)="load()">Retry</button> }
          <button type="button" class="icon-btn" aria-label="Dismiss message" (click)="error.set(null)">✕</button>
        </div>
      }
      <p class="sr-only" aria-live="polite">{{ liveStatus() }}</p>

      <div class="grid" [class.reading]="!!active()">
        <section class="col list" aria-label="Messages" [attr.aria-busy]="loading()">
          @for (s of submissions(); track s.id) {
            <button type="button" class="row" [class.on]="s.id === active()?.id" [class.unread]="s.status === 'new'"
                    [attr.aria-current]="s.id === active()?.id ? 'true' : null" (click)="open(s)">
              <span class="row-top">
                <span class="who">
                  @if (s.status === 'new') { <span class="dot" aria-hidden="true"></span><span class="sr-only">Unread: </span> }
                  {{ s.name }}
                </span>
                <span class="when">{{ s.createdAt | date:'d MMM, HH:mm' }}</span>
              </span>
              <span class="preview">{{ s.message }}</span>
              <span class="row-tags">
                <span class="badge" [ngClass]="tone(s.status)">{{ statusLabel(s.status) }}</span>
                @if (s.replies.length) { <span class="badge neutral">{{ s.replies.length }} repl{{ s.replies.length === 1 ? 'y' : 'ies' }}</span> }
              </span>
            </button>
          }
          @if (!submissions().length && !loading() && !loadFailed()) {
            <div class="empty">
              <span class="empty-icon" aria-hidden="true">📭</span>
              <span>{{ filter() === 'all' ? 'No messages yet.' : 'No ' + currentFilterLabel().toLowerCase() + ' messages.' }}</span>
            </div>
          }
          @if (loading() && !submissions().length) {
            <div class="pad">
              <app-loading-state mode="list" [count]="4" [compact]="true" title="Loading inbox…" />
            </div>
          }
        </section>

        <section class="col detail" aria-label="Message">
          @if (active(); as s) {
            <header class="d-head">
              <button type="button" class="btn-ghost btn-sm back" (click)="closeDetail()">← All messages</button>
              <div class="d-who">
                <h2>{{ s.name }}</h2>
                <a class="email" [href]="'mailto:' + s.email">{{ s.email }}</a>
              </div>
              <div class="d-ops">
                <a class="btn primary xs" [href]="mailtoFor(s)" target="_blank" rel="noopener"
                   title="Open your mail client with this reply">✉ Open in mail app</a>
                @if (s.status !== 'archived') {
                  <button type="button" class="btn secondary xs" [disabled]="busy()" (click)="setStatus(s, 'archived')">Archive</button>
                }
                @if (s.status !== 'spam') {
                  <button type="button" class="btn secondary xs" [disabled]="busy()" (click)="setStatus(s, 'spam')">Spam</button>
                }
                <button type="button" class="btn danger xs" [disabled]="busy()" (click)="remove(s)">Delete</button>
              </div>
            </header>

            <div class="meta">
              <span class="badge" [ngClass]="tone(s.status)">{{ statusLabel(s.status) }}</span>
              <span>Received {{ s.createdAt | date:'medium' }}</span>
              <span>· via {{ s.source }}</span>
              @if (s.latitude !== null && s.longitude !== null) {
                <a [href]="mapUrl(s)" target="_blank" rel="noopener noreferrer">· 📍 shared location</a>
              }
              @if (s.userAgent) { <span class="ua" [title]="s.userAgent">· {{ s.userAgent }}</span> }
            </div>

            <div class="thread">
              <div class="bubble in">
                <span class="body">{{ s.message }}</span>
                <span class="time">{{ s.createdAt | date:'shortTime' }}</span>
              </div>
              @for (r of s.replies; track $index) {
                <div class="bubble out">
                  <span class="body">{{ r.body }}</span>
                  <span class="time">{{ r.sentAt | date:'d MMM, HH:mm' }}
                    @if (r.markedSent) { · sent ✓ }
                    @else { · <button type="button" class="mini" (click)="markSent(s, $index)">mark as sent</button> }
                  </span>
                </div>
              }
            </div>

            <form class="composer" (ngSubmit)="sendReply(s)">
              <label for="ci-draft" class="sr-only">Reply to {{ s.name }}</label>
              <textarea id="ci-draft" class="input" rows="3" [(ngModel)]="draft" name="draft"
                        aria-describedby="ci-note" (keydown.control.enter)="sendReply(s)" (keydown.meta.enter)="sendReply(s)"
                        placeholder="Write a reply — it's saved here, then send it from your mail app…"></textarea>
              <button class="btn primary sm" type="submit" [class.btn-spin]="busy()" [disabled]="!draft.trim() || busy()">
                {{ busy() ? 'Saving…' : 'Save reply' }}
              </button>
            </form>
            <p class="note" id="ci-note">Replies are recorded here. Use <strong>Open in mail app</strong> to actually send —
              this API has no mail sender configured. <kbd>Ctrl</kbd>+<kbd>Enter</kbd> saves.</p>
          } @else {
            <div class="empty">
              <span class="empty-icon" aria-hidden="true">✉️</span>
              <span>Select a message to read it and reply.</span>
            </div>
          }
        </section>
      </div>
    </div>
  `,
  styles: [`
    .page { padding: var(--space-5); max-width: var(--content-max); margin: 0 auto; }
    .head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-4); flex-wrap: wrap; margin-bottom: var(--space-4); }
    .subtitle { margin: var(--space-1) 0 0; }
    .unread-count { color: var(--brand); }
    .tabs { display: flex; gap: var(--space-1); flex-wrap: wrap; padding: 3px; background: var(--surface-2);
            border: 1px solid var(--border); border-radius: var(--radius-md); }
    .tab { background: transparent; border: 0; border-radius: var(--radius-sm); min-height: 2rem;
           padding: .3rem .75rem; cursor: pointer; color: var(--muted); font-size: var(--text-sm); font-weight: 500; }
    .tab:hover { color: var(--text); }
    .tab:focus-visible, .row:focus-visible { outline: none; box-shadow: inset var(--focus-ring); }
    .tab.on { background: var(--surface); color: var(--text-strong); box-shadow: var(--shadow-sm); font-weight: 600; }
    .banner { margin-bottom: var(--space-3); }
    .grid { display: grid; grid-template-columns: 340px 1fr; gap: var(--space-4); }
    .col { border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface);
           box-shadow: var(--shadow-sm); max-height: 72vh; overflow-y: auto; }
    .row { display: flex; flex-direction: column; gap: .3rem; width: 100%; text-align: left;
           background: none; border: none; border-bottom: 1px solid var(--border);
           padding: .7rem .9rem; cursor: pointer; color: var(--text); font: inherit; }
    .row:hover { background: var(--surface-2); }
    .row.on { background: var(--brand-soft); box-shadow: inset 3px 0 0 var(--brand); }
    .row.unread .who { font-weight: 700; color: var(--text-strong); }
    .row-top { display: flex; justify-content: space-between; gap: var(--space-2); font-size: var(--text-base); }
    .who { display: inline-flex; align-items: center; gap: .4rem; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .dot { width: .5rem; height: .5rem; border-radius: 50%; background: var(--brand); flex-shrink: 0; }
    .when { color: var(--muted); font-size: var(--text-xs); white-space: nowrap; }
    .preview { color: var(--muted); font-size: var(--text-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row-tags { display: flex; gap: .3rem; }
    .empty-icon { font-size: 2rem; }
    .detail { display: flex; flex-direction: column; }
    .d-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-2);
              flex-wrap: wrap; padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); }
    .d-who { min-width: 0; }
    .d-head h2 { margin: 0; font-size: var(--text-lg); }
    .back { display: none; }
    .email { font-size: var(--text-sm); word-break: break-all; }
    .d-ops { display: flex; gap: .3rem; flex-wrap: wrap; }
    .meta { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem; padding: var(--space-2) var(--space-4); color: var(--muted);
            font-size: var(--text-xs); border-bottom: 1px solid var(--border); }
    .ua { max-width: 26rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .thread { flex: 1; display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4); background: var(--bg); }
    .bubble { max-width: 78%; display: flex; flex-direction: column; gap: .25rem;
              border: 1px solid var(--border); border-radius: var(--radius-lg); padding: .55rem .75rem; background: var(--surface); }
    .bubble.in { border-bottom-left-radius: 4px; }
    .bubble.out { align-self: flex-end; background: var(--brand); color: var(--brand-text); border-color: transparent; border-bottom-right-radius: 4px; }
    .body { white-space: pre-wrap; word-break: break-word; font-size: var(--text-base); }
    .time { font-size: .68rem; opacity: .8; align-self: flex-end; }
    .mini { background: none; border: none; color: inherit; text-decoration: underline;
            cursor: pointer; font-size: .68rem; padding: 0; }
    .composer { display: flex; gap: var(--space-2); align-items: flex-end; padding: var(--space-3) var(--space-4);
                border-top: 1px solid var(--border); }
    .composer .input { flex: 1; resize: vertical; min-height: 4.5rem; }
    .note { margin: 0; padding: 0 var(--space-4) var(--space-3); color: var(--muted); font-size: var(--text-xs); }
    .btn { display: inline-flex; align-items: center; gap: .35rem; border: 1px solid transparent;
           border-radius: var(--radius-sm); padding: .45rem .8rem; font-size: var(--text-sm); cursor: pointer; text-decoration: none; }
    .btn.sm { padding: .4rem .8rem; } .btn.xs { padding: .25rem .6rem; font-size: var(--text-xs); }
    .btn.primary { background: var(--brand); color: var(--brand-text); }
    .btn.primary:hover:not(:disabled) { background: var(--brand-strong); }
    .btn.secondary { background: var(--surface); color: var(--text); border-color: var(--border-strong); }
    .btn.secondary:hover:not(:disabled) { background: var(--surface-2); }
    .btn.danger { background: transparent; color: var(--danger); border-color: var(--danger-border); }
    .btn.danger:hover:not(:disabled) { background: var(--danger-soft); }
    .btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .btn:disabled { opacity: .5; cursor: default; }
    .pad { padding: var(--space-4); }
    @media (max-width: 860px) {
      .page { padding: var(--space-4); }
      .grid { grid-template-columns: 1fr; }
      .col { max-height: none; }
      /* One pane at a time on a phone: the list, or the message you opened from it. */
      .grid.reading .list, .grid:not(.reading) .detail { display: none; }
      .back { display: inline-flex; flex-basis: 100%; justify-content: flex-start; padding-inline: 0; }
      .bubble { max-width: 92%; }
      .composer { flex-direction: column; align-items: stretch; }
    }
  `],
})
export class ContactInboxComponent implements OnInit {
  private api = inject(ContactInboxService);

  readonly filters = FILTERS;
  submissions = signal<ContactSubmission[]>([]);
  active = signal<ContactSubmission | null>(null);
  filter = signal<ContactStatus | 'all'>('all');
  error = signal<string | null>(null);
  loading = signal(false);
  busy = signal(false);
  /** True when the list itself failed — the banner then offers a retry rather than only a dismiss. */
  loadFailed = signal(false);
  liveStatus = signal('');
  /** Unread across every status — the filtered list alone would say "0 unread" on the Spam tab. */
  private totalUnread = signal<number | null>(null);
  draft = '';

  readonly summaryUnread = computed(() =>
    this.totalUnread() ?? this.submissions().filter(s => s.status === 'new').length);
  readonly currentFilterLabel = computed(() => FILTERS.find(f => f.key === this.filter())?.label ?? '');

  ngOnInit(): void { this.load(); }

  statusLabel(status: ContactStatus): string {
    return status === 'new' ? 'Unread' : status.charAt(0).toUpperCase() + status.slice(1);
  }

  tone(status: ContactStatus): string {
    switch (status) {
      case 'new': return 'info';
      case 'replied': return 'ok';
      case 'spam': return 'danger';
      default: return 'neutral';
    }
  }

  closeDetail(): void {
    this.active.set(null);
    this.draft = '';
  }

  setFilter(key: ContactStatus | 'all'): void {
    this.filter.set(key);
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.api.summary({ silent: true }).subscribe({
      next: sum => this.totalUnread.set(sum.unread),
      error: () => this.totalUnread.set(null),
    });
    const status = this.filter();
    this.api.list(status === 'all' ? undefined : status).subscribe({
      next: list => {
        this.submissions.set(list);
        this.loading.set(false);
        // Keep the open message in sync with the refreshed list.
        const open = this.active();
        if (open) this.active.set(list.find(s => s.id === open.id) ?? null);
      },
      error: () => {
        this.loading.set(false);
        this.loadFailed.set(true);
        this.error.set('Could not load the inbox.');
      },
    });
  }

  open(s: ContactSubmission): void {
    this.draft = '';
    this.error.set(null);
    this.active.set(s);
    // Fetching marks it read server-side, so refresh the list to drop the unread styling.
    this.api.open(s.id).subscribe({
      next: full => { this.active.set(full); if (s.status === 'new') this.load(); },
      error: () => this.error.set('Could not open that message.'),
    });
  }

  sendReply(s: ContactSubmission): void {
    const body = this.draft.trim();
    if (!body || this.busy()) return;
    this.busy.set(true);
    this.api.reply(s.id, body).subscribe({
      next: updated => {
        this.draft = '';
        this.active.set(updated);
        this.busy.set(false);
        this.liveStatus.set('Reply saved.');
        this.load();
      },
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.error.set(e.error?.error ?? 'Could not save the reply.');
      },
    });
  }

  markSent(s: ContactSubmission, index: number): void {
    this.api.markReplySent(s.id, index).subscribe({
      next: updated => this.active.set(updated),
      error: () => this.error.set('Could not update that reply.'),
    });
  }

  setStatus(s: ContactSubmission, status: ContactStatus): void {
    this.busy.set(true);
    this.api.setStatus(s.id, status).subscribe({
      next: () => {
        this.busy.set(false);
        this.liveStatus.set(`Moved to ${this.statusLabel(status).toLowerCase()}.`);
        this.load();
      },
      error: () => { this.busy.set(false); this.error.set('Could not update the message.'); },
    });
  }

  remove(s: ContactSubmission): void {
    if (!confirm(`Delete the message from ${s.name}? This cannot be undone.`)) return;
    this.busy.set(true);
    this.api.remove(s.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.active.set(null);
        this.liveStatus.set('Message deleted.');
        this.load();
      },
      error: () => { this.busy.set(false); this.error.set('Could not delete the message.'); },
    });
  }

  /** A mail-client link pre-filled with the latest saved reply — how a reply actually gets sent. */
  mailtoFor(s: ContactSubmission): string {
    const latest = s.replies.length ? s.replies[s.replies.length - 1].body : '';
    const quoted = s.message.split('\n').map(line => `> ${line}`).join('\n');
    const body = `${latest}\n\n---\nYou wrote:\n${quoted}`;
    return `mailto:${encodeURIComponent(s.email)}`
      + `?subject=${encodeURIComponent('Re: your message')}`
      + `&body=${encodeURIComponent(body)}`;
  }

  mapUrl(s: ContactSubmission): string {
    return `https://www.openstreetmap.org/?mlat=${s.latitude}&mlon=${s.longitude}#map=13/${s.latitude}/${s.longitude}`;
  }
}
