import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, computed, effect, inject, signal, viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, interval, switchMap, throttleTime } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { VisitorChatService } from '../../core/services/visitor-chat.service';
import { LoadingStateComponent } from '../../shared/loading-state.component';
import { I18nService } from '../../core/services/i18n.service';
import { LocaleFormat } from '../inbox/locale-format';
import {
  VisitorChatMessageView, VisitorChatSessionView, VisitorChatStatus, VisitorChatThread,
} from '../../core/models/visitor-chat.models';

/** `label` is a translation key. */
const FILTERS: { key: VisitorChatStatus | 'all'; label: string }[] = [
  { key: 'open', label: 'admin.visitorChat.status.open' },
  { key: 'all', label: 'admin.common.all' },
  { key: 'closed', label: 'admin.visitorChat.status.closed' },
  { key: 'blocked', label: 'admin.visitorChat.status.blocked' },
];

/** How often the queue and the open conversation refresh, in milliseconds. */
const QUEUE_POLL_MS = 6_000;
const THREAD_POLL_MS = 3_000;
/** How long a transient error banner stays up before clearing itself, in milliseconds. */
const ERROR_TOAST_MS = 6_000;

/** `current` plus whichever of `incoming` it doesn't already hold (matched by id), in order. */
function appendNew(current: VisitorChatMessageView[], incoming: VisitorChatMessageView[]): VisitorChatMessageView[] {
  const seen = new Set(current.map(m => m.id));
  const fresh = incoming.filter(m => !seen.has(m.id));
  return fresh.length ? [...current, ...fresh] : current;
}

/**
 * Live chat with people on the public sites — the bubble on the portfolio, answered from here. Kept
 * separate from Messages on purpose: those are colleagues with accounts, these are strangers, and the
 * two want different handling (no presence to trust, moderation to hand, personal data to be careful of).
 *
 * There is no socket for this: the visitor side is anonymous and the hub is authenticated, so both ends
 * poll. Typing is a timestamp the server expires, which is why a closed tab never leaves a stuck dot.
 */
@Component({
  selector: 'app-visitor-chat',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, LoadingStateComponent],
  template: `
    <div class="page">
      <header class="head">
        <div>
          <h1 class="page-title">{{ t('admin.visitorChat.title') }}</h1>
          <p class="subtitle">
            {{ t('admin.visitorChat.subtitle') }}
            @if (waiting() > 0) { <strong class="waiting">{{ t('admin.visitorChat.waiting', { count: fmt.number(waiting()) }) }}</strong> · }
            {{ t('admin.visitorChat.onlineNow', { count: fmt.number(onlineCount()) }) }}
            @if (stale()) { · <span class="stale" role="status">{{ t('admin.common.reconnecting') }}</span> }
          </p>
        </div>
        <div class="tabs" role="group" [attr.aria-label]="t('admin.visitorChat.filter')">
          @for (f of filters; track f.key) {
            <button type="button" class="tab" [class.on]="filter() === f.key" [attr.aria-pressed]="filter() === f.key"
                    (click)="setFilter(f.key)">{{ t(f.label) }}</button>
          }
        </div>
      </header>

      @if (error(); as msg) {
        <div class="banner" role="alert">
          <span class="grow">⚠️ {{ msg }}</span>
          @if (loadFailed()) { <button type="button" class="btn-sm btn-secondary" (click)="load()">{{ t('common.actions.retry') }}</button> }
          <button type="button" class="icon-btn" [attr.aria-label]="t('admin.common.dismissMessage')" (click)="error.set(null)">✕</button>
        </div>
      }

      <div class="grid" [class.reading]="!!active()">
        <section class="col list" [attr.aria-label]="t('admin.visitorChat.conversations')" [attr.aria-busy]="loading()">
          @for (s of sessions(); track s.id) {
            <button type="button" class="row" [class.on]="s.id === active()?.id" [class.unread]="s.unreadForStaff > 0"
                    [attr.aria-current]="s.id === active()?.id ? 'true' : null" (click)="open(s)">
              <span class="row-top">
                <span class="who">
                  <span class="dot" [class.live]="s.visitorOnline" aria-hidden="true"></span>
                  <span class="truncate">{{ s.displayName || t('admin.visitorChat.visitor') }}</span>
                  <span class="sr-only">({{ t(s.visitorOnline ? 'admin.common.online' : 'admin.common.offline') }})</span>
                </span>
                <span class="when">{{ fmt.date(s.lastMessageAt, 'dayMonthTime') }}</span>
              </span>
              <span class="preview">
                @if (s.visitorTyping) { <em>{{ t('admin.common.typing') }}</em> } @else { {{ s.lastMessagePreview }} }
              </span>
              <span class="row-tags">
                <span class="badge neutral">{{ s.source }}</span>
                @if (s.status !== 'open') { <span class="badge" [class.danger]="s.status === 'blocked'" [class.warn]="s.status !== 'blocked'">{{ statusLabel(s.status) }}</span> }
                @if (s.unreadForStaff > 0) { <span class="badge count">{{ t('admin.visitorChat.newCount', { count: fmt.number(s.unreadForStaff) }) }}</span> }
              </span>
            </button>
          }
          @if (!sessions().length && !loading() && !loadFailed()) {
            <div class="empty">
              <span class="empty-icon" aria-hidden="true">🙋</span>
              <span>{{ t(filter() === 'open' ? 'admin.visitorChat.emptyOpen' : 'admin.visitorChat.empty') }}</span>
            </div>
          }
          @if (loading() && !sessions().length) {
            <div class="pad">
              <app-loading-state mode="list" [count]="4" [compact]="true" [title]="t('admin.visitorChat.loading')" />
            </div>
          }
        </section>

        <section class="col detail" [attr.aria-label]="t('admin.visitorChat.conversation')">
          @if (active(); as s) {
            <header class="d-head">
              <button type="button" class="btn-ghost btn-sm back" (click)="closeDetail()">← {{ t('admin.visitorChat.allConversations') }}</button>
              <div class="d-who">
                <h2>
                  <span class="dot" [class.live]="s.visitorOnline" aria-hidden="true"></span>
                  {{ s.displayName || t('admin.visitorChat.visitor') }}
                  <span class="sr-only">({{ t(s.visitorOnline ? 'admin.common.online' : 'admin.common.offline') }})</span>
                </h2>
                @if (s.email) { <a class="email" [href]="'mailto:' + s.email">{{ s.email }}</a> }
                <span class="muted small">{{ t('admin.visitorChat.fromStarted', { source: s.source, date: fmt.date(s.createdAt, 'dayMonthTime') }) }}</span>
              </div>
              @if (isAdmin()) {
                <div class="d-ops">
                  @if (s.status === 'open') {
                    <button type="button" class="btn secondary xs" [disabled]="busy()" (click)="setStatus(s, 'closed')">{{ t('common.actions.close') }}</button>
                  } @else {
                    <button type="button" class="btn secondary xs" [disabled]="busy()" (click)="setStatus(s, 'open')">{{ t('admin.visitorChat.reopen') }}</button>
                  }
                  @if (s.status !== 'blocked') {
                    <button type="button" class="btn secondary xs" [disabled]="busy()" (click)="setStatus(s, 'blocked')">{{ t('admin.visitorChat.block') }}</button>
                  }
                  <button type="button" class="btn danger xs" [disabled]="busy()" (click)="remove(s)">{{ t('common.actions.delete') }}</button>
                </div>
              }
            </header>

            <div class="thread" #thread role="log" aria-live="polite" [attr.aria-label]="t('admin.contact.messages')">
              @for (m of messages(); track m.id) {
                <div class="bubble" [class.out]="m.author === 'staff'">
                  <span class="sr-only">{{ m.author === 'staff' ? (m.staffName || t('admin.visitorChat.staff')) : (s.displayName || t('admin.visitorChat.visitor')) }}:</span>
                  <span class="body">{{ m.body }}</span>
                  <span class="time">
                    @if (m.author === 'staff' && m.staffName) { {{ m.staffName }} · }
                    {{ fmt.date(m.sentAt, 'dayMonthTime') }}
                  </span>
                </div>
              } @empty {
                <p class="muted small center">{{ t(threadLoading() ? 'admin.visitorChat.loadingConversation' : 'admin.contact.emptyAll') }}</p>
              }
              @if (s.visitorTyping) {
                <div class="bubble typing">
                  <span class="body"><em>{{ t('admin.common.isTyping', { name: s.displayName || t('admin.visitorChat.visitor') }) }}</em></span>
                </div>
              }
            </div>

            @if (s.status === 'blocked') {
              <p class="note">{{ t('admin.visitorChat.blockedNote') }}</p>
            } @else {
              <form class="composer" (ngSubmit)="send(s)">
                <label for="vc-draft" class="sr-only">{{ t('admin.contact.replyTo', { name: s.displayName || t('admin.visitorChat.visitor') }) }}</label>
                <textarea id="vc-draft" class="input" rows="2" [(ngModel)]="draft" name="draft"
                          (ngModelChange)="onTyping(s)" (keydown.enter)="onEnter($any($event), s)"
                          [placeholder]="t('admin.visitorChat.replyPlaceholder')"></textarea>
                <button class="btn primary sm" type="submit" [class.btn-spin]="busy()" [disabled]="!draft.trim() || busy()">{{ t('common.actions.send') }}</button>
              </form>
              <p class="hint keys"><kbd>Enter</kbd> {{ t('admin.common.keys.enterSends') }} · <kbd>Shift</kbd>+<kbd>Enter</kbd> {{ t('admin.common.keys.newLine') }}</p>
            }
          } @else {
            <div class="empty">
              <span class="empty-icon" aria-hidden="true">💬</span>
              <span>{{ t('admin.visitorChat.selectHint') }}</span>
            </div>
          }
        </section>
      </div>
    </div>
  `,
  styles: [`
    .page { padding:var(--space-5); max-width:var(--content-max); margin:0 auto; }
    .head { display:flex; align-items:flex-start; justify-content:space-between; gap:var(--space-4); flex-wrap:wrap; margin-bottom:var(--space-4); }
    .subtitle { margin:var(--space-1) 0 0; }
    .waiting { color:var(--brand); }
    .stale { color:var(--warning); }
    .tabs { display:flex; gap:var(--space-1); flex-wrap:wrap; padding:3px; background:var(--surface-2);
      border:1px solid var(--border); border-radius:var(--radius-md); }
    .tab { background:transparent; border:0; border-radius:var(--radius-sm); min-height:2rem; padding:.3rem .75rem;
      cursor:pointer; color:var(--muted); font-size:var(--text-sm); font-weight:500; }
    .tab:hover { color:var(--text); }
    .tab.on { background:var(--surface); color:var(--text-strong); box-shadow:var(--shadow-sm); font-weight:600; }
    .tab:focus-visible, .row:focus-visible { outline:none; box-shadow:inset var(--focus-ring); }
    .banner { margin-bottom:var(--space-3); }
    .grid { display:grid; grid-template-columns:330px 1fr; gap:var(--space-4); }
    .col { border:1px solid var(--border); border-radius:var(--radius-lg); background:var(--surface); box-shadow:var(--shadow-sm);
      max-height:74vh; overflow-y:auto; }
    .row { display:flex; flex-direction:column; gap:.3rem; width:100%; text-align:left; background:none; font:inherit;
      border:none; border-bottom:1px solid var(--border); padding:.7rem .9rem; cursor:pointer; color:var(--text); }
    .row:hover { background:var(--surface-2); }
    .row.on { background:var(--brand-soft); box-shadow:inset 3px 0 0 var(--brand); }
    .row.unread .who { font-weight:700; color:var(--text-strong); }
    .row-top { display:flex; justify-content:space-between; gap:var(--space-2); font-size:var(--text-base); }
    .who { display:inline-flex; align-items:center; gap:.35rem; min-width:0; }
    .dot { display:inline-block; width:.5rem; height:.5rem; border-radius:50%; background:var(--border-strong); flex:none; }
    .dot.live { background:var(--success); box-shadow:0 0 0 2px color-mix(in srgb, var(--success) 25%, transparent); }
    .when { color:var(--muted); font-size:var(--text-xs); white-space:nowrap; }
    .preview { color:var(--muted); font-size:var(--text-sm); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .row-tags { display:flex; gap:.3rem; flex-wrap:wrap; }
    .row-tags .badge { text-transform:capitalize; }
    .badge.count { background:var(--brand); color:var(--brand-text); }
    .empty-icon { font-size:2rem; }
    .detail { display:flex; flex-direction:column; }
    .d-head { display:flex; align-items:flex-start; justify-content:space-between; gap:var(--space-2); flex-wrap:wrap;
      padding:var(--space-3) var(--space-4); border-bottom:1px solid var(--border); position:sticky; top:0; background:var(--surface); z-index:1; }
    .d-who { display:flex; flex-direction:column; gap:.15rem; min-width:0; }
    .d-head h2 { display:inline-flex; align-items:center; gap:.4rem; margin:0; font-size:var(--text-lg); }
    .back { display:none; }
    .email { font-size:var(--text-sm); word-break:break-all; }
    .d-ops { display:flex; gap:.3rem; flex-wrap:wrap; }
    .thread { flex:1; display:flex; flex-direction:column; gap:var(--space-2); padding:var(--space-4); background:var(--bg); min-height:12rem; }
    .bubble { max-width:78%; display:flex; flex-direction:column; gap:.25rem; border:1px solid var(--border);
      border-radius:var(--radius-lg); border-bottom-left-radius:4px; padding:.55rem .75rem; background:var(--surface); }
    .bubble.out { align-self:flex-end; background:var(--brand); color:var(--brand-text); border-color:transparent;
      border-bottom-left-radius:var(--radius-lg); border-bottom-right-radius:4px; }
    .bubble.typing { opacity:.75; }
    .body { white-space:pre-wrap; word-break:break-word; font-size:var(--text-base); }
    .time { font-size:.68rem; opacity:.8; align-self:flex-end; }
    .composer { display:flex; gap:var(--space-2); align-items:flex-end; padding:var(--space-3) var(--space-4) var(--space-1); border-top:1px solid var(--border); }
    .composer .input { flex:1; resize:vertical; }
    .keys { margin:0; padding:0 var(--space-4) var(--space-3); font-size:var(--text-xs); }
    .note { margin:0; padding:var(--space-3) var(--space-4); color:var(--muted); font-size:var(--text-sm); border-top:1px solid var(--border); }
    .btn { display:inline-flex; align-items:center; gap:.35rem; border:1px solid transparent; border-radius:var(--radius-sm);
      padding:.45rem .8rem; font-size:var(--text-sm); cursor:pointer; }
    .btn.sm { padding:.4rem .8rem; } .btn.xs { padding:.25rem .6rem; font-size:var(--text-xs); }
    .btn.primary { background:var(--brand); color:var(--brand-text); }
    .btn.primary:hover:not(:disabled) { background:var(--brand-strong); }
    .btn.secondary { background:var(--surface); color:var(--text); border-color:var(--border-strong); }
    .btn.secondary:hover:not(:disabled) { background:var(--surface-2); }
    .btn.danger { background:transparent; color:var(--danger); border-color:var(--danger-border); }
    .btn.danger:hover:not(:disabled) { background:var(--danger-soft); }
    .btn:focus-visible { outline:none; box-shadow:var(--focus-ring); }
    .btn:disabled { opacity:.5; cursor:default; }
    .small { font-size:var(--text-xs); } .pad { padding:var(--space-4); } .center { text-align:center; }
    @media (max-width: 900px) {
      .page { padding:var(--space-4); }
      .grid { grid-template-columns:1fr; }
      .col { max-height:none; }
      .grid.reading .list, .grid:not(.reading) .detail { display:none; }
      .back { display:inline-flex; flex-basis:100%; justify-content:flex-start; padding-inline:0; }
      .bubble { max-width:92%; }
    }
  `],
})
export class VisitorChatComponent implements OnInit {
  private api = inject(VisitorChatService);
  private readonly i18n = inject(I18nService);
  /** Template shorthand; a method call (not a pure pipe) so a language switch re-renders in place. */
  protected readonly t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected readonly fmt = new LocaleFormat(this.i18n);
  private auth = inject(AuthService);
  private destroyRef = inject(DestroyRef);

  readonly filters = FILTERS;

  sessions = signal<VisitorChatSessionView[]>([]);
  active = signal<VisitorChatSessionView | null>(null);
  messages = signal<VisitorChatMessageView[]>([]);
  filter = signal<VisitorChatStatus | 'all'>('open');
  loading = signal(false);
  busy = signal(false);
  error = signal<string | null>(null);
  /** The list itself failed to load — the banner offers a retry. */
  loadFailed = signal(false);
  /** A background refresh failed; shown quietly instead of re-raising a banner every few seconds. */
  stale = signal(false);
  threadLoading = signal(false);
  draft = '';

  private readonly threadEl = viewChild<ElementRef<HTMLElement>>('thread');

  readonly waiting = computed(() =>
    this.sessions().reduce((total, s) => total + (s.unreadForStaff > 0 ? 1 : 0), 0));
  readonly onlineCount = computed(() => this.sessions().filter(s => s.visitorOnline).length);

  /** Typing pings are throttled: one every few seconds is enough to keep the dot alive. */
  private readonly typing$ = new Subject<string>();
  /** True while a thread poll is outstanding, so a slow network doesn't stack overlapping polls. */
  private pollInFlight = false;

  constructor() {
    // A transient action error clears itself after a few seconds (load failures stay up with Retry).
    effect(onCleanup => {
      if (!this.error() || this.loadFailed()) return;
      const timer = setTimeout(() => this.error.set(null), ERROR_TOAST_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  isAdmin(): boolean { return this.auth.hasRole('Admin'); }

  statusLabel(status: string): string {
    return ['open', 'closed', 'blocked'].includes(status) ? this.t('admin.visitorChat.status.' + status) : status;
  }

  ngOnInit(): void {
    this.load();

    interval(QUEUE_POLL_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.refreshQueue());

    interval(THREAD_POLL_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.refreshThread());

    this.typing$
      .pipe(throttleTime(3_000), switchMap(id => this.api.typing(id)), takeUntilDestroyed(this.destroyRef))
      .subscribe({ error: () => {} });
  }

  setFilter(key: VisitorChatStatus | 'all'): void {
    this.filter.set(key);
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.error.set(null);
    this.fetchQueue(() => this.loading.set(false));
  }

  closeDetail(): void {
    this.active.set(null);
    this.messages.set([]);
    this.draft = '';
  }

  /** Enter sends, Shift+Enter keeps the newline — the convention of every chat box. */
  onEnter(event: KeyboardEvent, session: VisitorChatSessionView): void {
    if (event.shiftKey || event.isComposing) return;
    event.preventDefault();
    this.send(session);
  }

  private refreshQueue(): void {
    if (this.loading()) return;
    this.fetchQueue(undefined, true);
  }

  private fetchQueue(done?: () => void, silent = false): void {
    const status = this.filter();
    this.api.list(status === 'all' ? undefined : status, { silent }).subscribe({
      next: list => {
        this.sessions.set(list);
        this.stale.set(false);
        // Keep the open conversation's header (online, typing, status) in step with the queue.
        const open = this.active();
        if (open) {
          const fresh = list.find(s => s.id === open.id);
          if (fresh) this.active.set(fresh);
        }
        done?.();
      },
      error: () => {
        done?.();
        if (silent) { this.stale.set(true); return; }
        this.loadFailed.set(true);
        this.error.set(this.t('admin.visitorChat.err.load'));
      },
    });
  }

  open(session: VisitorChatSessionView): void {
    this.draft = '';
    this.error.set(null);
    this.active.set(session);
    this.messages.set([]);
    this.threadLoading.set(true);
    this.api.open(session.id).subscribe({
      next: thread => { this.threadLoading.set(false); this.apply(thread, true); },
      error: () => { this.threadLoading.set(false); this.error.set(this.t('admin.visitorChat.err.open')); },
    });
  }

  private refreshThread(): void {
    const session = this.active();
    if (!session || this.pollInFlight) return;
    const after = this.messages().at(-1)?.id ?? null;
    this.pollInFlight = true;
    this.api.poll(session.id, after).subscribe({
      next: thread => { this.pollInFlight = false; this.apply(thread, false); },
      error: () => { this.pollInFlight = false; },
    });
  }

  /**
   * Appends what arrived (or replaces the thread when it was just opened) and refreshes the header.
   * A response for a conversation the operator has since left is dropped, so two visitors' threads
   * never mix; and messages are de-duplicated by id, because a poll that was already in flight when a
   * reply was sent can return that same reply.
   */
  private apply(thread: VisitorChatThread, replace: boolean): void {
    if (this.active()?.id !== thread.session.id) return;
    this.active.set(thread.session);
    if (!replace && !thread.messages.length) return;
    this.messages.update(current => replace ? thread.messages : appendNew(current, thread.messages));
    this.scrollToLatest(replace);
  }

  /** Keeps the newest message in view — unless the reader has scrolled up to read history. */
  private scrollToLatest(force: boolean): void {
    const scroller = this.threadEl()?.nativeElement.closest('.col') as HTMLElement | null;
    if (!scroller) return;
    const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
    if (force || nearBottom) setTimeout(() => scroller.scrollTo({ top: scroller.scrollHeight }));
  }

  send(session: VisitorChatSessionView): void {
    const body = this.draft.trim();
    if (!body || this.busy()) return;
    this.error.set(null);
    this.busy.set(true);
    this.api.reply(session.id, body).subscribe({
      next: message => {
        this.draft = '';
        this.busy.set(false);
        if (this.active()?.id === session.id) {
          this.messages.update(current => appendNew(current, [message]));
          this.scrollToLatest(true);
        }
        this.refreshQueue();
      },
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.error.set(e.error?.error ?? this.t('admin.visitorChat.err.send'));
      },
    });
  }

  onTyping(session: VisitorChatSessionView): void {
    if (this.draft.trim()) this.typing$.next(session.id);
  }

  setStatus(session: VisitorChatSessionView, status: VisitorChatStatus): void {
    if (status === 'blocked' && !confirm(this.t('admin.visitorChat.confirmBlock'))) return;
    this.error.set(null);
    this.busy.set(true);
    this.api.setStatus(session.id, status).subscribe({
      next: () => { this.busy.set(false); this.load(); },
      error: () => { this.busy.set(false); this.error.set(this.t('admin.visitorChat.err.status')); },
    });
  }

  remove(session: VisitorChatSessionView): void {
    if (!confirm(this.t('admin.visitorChat.confirmDelete'))) return;
    this.error.set(null);
    this.busy.set(true);
    this.api.remove(session.id).subscribe({
      next: () => { this.busy.set(false); this.closeDetail(); this.load(); },
      error: () => { this.busy.set(false); this.error.set(this.t('admin.visitorChat.err.delete')); },
    });
  }
}
