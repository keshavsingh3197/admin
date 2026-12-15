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
import {
  VisitorChatMessageView, VisitorChatSessionView, VisitorChatStatus, VisitorChatThread,
} from '../../core/models/visitor-chat.models';

const FILTERS: { key: VisitorChatStatus | 'all'; label: string }[] = [
  { key: 'open', label: 'Open' },
  { key: 'all', label: 'All' },
  { key: 'closed', label: 'Closed' },
  { key: 'blocked', label: 'Blocked' },
];

/** How often the queue and the open conversation refresh, in milliseconds. */
const QUEUE_POLL_MS = 6_000;
const THREAD_POLL_MS = 3_000;
/** How long an error toast stays up before clearing itself, in milliseconds. */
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
          <h1>Visitor chat</h1>
          <p class="subtitle">
            People chatting from the public sites.
            @if (waiting() > 0) { <strong>{{ waiting() }} waiting</strong> · }
            {{ onlineCount() }} online now
          </p>
        </div>
        <div class="tabs" role="group" aria-label="Filter conversations">
          @for (f of filters; track f.key) {
            <button class="tab" type="button" [class.on]="filter() === f.key" [attr.aria-pressed]="filter() === f.key" (click)="setFilter(f.key)">{{ f.label }}</button>
          }
        </div>
      </header>

      <div class="grid" [class.has-active]="!!active()">
        <div class="col list">
          @for (s of sessions(); track s.id) {
            <button class="row" [class.on]="s.id === active()?.id" [class.unread]="s.unreadForStaff > 0"
                    (click)="open(s)">
              <span class="row-top">
                <span class="who">
                  <span class="dot" [class.live]="s.visitorOnline" aria-hidden="true"></span>
                  {{ s.displayName || 'Visitor' }}
                </span>
                <span class="when">{{ s.lastMessageAt | date:'d MMM, HH:mm' }}</span>
              </span>
              <span class="preview">
                @if (s.visitorTyping) { <em>typing…</em> } @else { {{ s.lastMessagePreview }} }
              </span>
              <span class="row-tags">
                <span class="tag">{{ s.source }}</span>
                @if (s.status !== 'open') { <span class="tag warn">{{ s.status }}</span> }
                @if (s.unreadForStaff > 0) { <span class="tag badge">{{ s.unreadForStaff }}</span> }
              </span>
            </button>
          }
          @if (!sessions().length && !loading()) { <p class="muted pad">No conversations yet.</p> }
          @if (loading()) {
            <div class="pad">
              <app-loading-state mode="list" [count]="4" [compact]="true" title="Loading visitor queue…" />
            </div>
          }
        </div>

        <div class="col detail">
          @if (active(); as s) {
            <header class="d-head">
              <button class="btn-ghost btn-sm back" type="button" (click)="closeDetail()" aria-label="Back to conversations"><span aria-hidden="true">←</span></button>
              <div class="d-who">
                <strong>
                  <span class="dot" [class.live]="s.visitorOnline" aria-hidden="true"></span>
                  {{ s.displayName || 'Visitor' }}
                </strong>
                @if (s.email) { <a class="email" [href]="'mailto:' + s.email">{{ s.email }}</a> }
                <span class="muted small">· from {{ s.source }} · started {{ s.createdAt | date:'d MMM, HH:mm' }}</span>
              </div>
              @if (isAdmin()) {
                <div class="d-ops">
                  @if (s.status === 'open') {
                    <button class="btn-secondary btn-sm" type="button" (click)="setStatus(s, 'closed')">Close</button>
                  } @else {
                    <button class="btn-secondary btn-sm" type="button" (click)="setStatus(s, 'open')">Reopen</button>
                  }
                  <button class="btn-secondary btn-sm" type="button" (click)="setStatus(s, 'blocked')">Block</button>
                  <button class="btn-danger btn-sm" type="button" (click)="remove(s)">Delete</button>
                </div>
              }
            </header>

            <div class="thread" #thread>
              @for (m of messages(); track m.id) {
                <div class="bubble" [class.out]="m.author === 'staff'">
                  <span class="body">{{ m.body }}</span>
                  <span class="time">
                    @if (m.author === 'staff' && m.staffName) { {{ m.staffName }} · }
                    {{ m.sentAt | date:'d MMM, HH:mm' }}
                  </span>
                </div>
              }
              @if (s.visitorTyping) {
                <div class="bubble typing" aria-live="polite">
                  <span class="body"><em>{{ s.displayName || 'Visitor' }} is typing…</em></span>
                </div>
              }
            </div>

            @if (s.status === 'blocked') {
              <p class="note">This visitor is blocked — they can't send anything, and replies won't reach them.</p>
            } @else {
              <form class="composer" (ngSubmit)="send(s)">
                <textarea class="input" rows="2" aria-label="Reply to visitor" [(ngModel)]="draft" name="draft"
                          (ngModelChange)="onTyping(s)"
                          placeholder="Reply — they see it in the chat bubble on the site…"></textarea>
                <button class="btn-primary btn-sm" type="submit" [disabled]="!draft.trim() || busy()">Send</button>
              </form>
            }
          } @else {
            <p class="muted pad">Pick a conversation to read and answer it.</p>
          }
        </div>
      </div>

      @if (error()) {
        <div class="toast" role="alert">
          <span>{{ error() }}</span>
          <button type="button" class="toast-close" aria-label="Dismiss" (click)="error.set(null)"><span aria-hidden="true">✕</span></button>
        </div>
      }
    </div>
  `,
  styles: [`
    .page { padding:1.5rem; max-width:1150px; margin:0 auto; }
    .head { display:flex; align-items:flex-start; justify-content:space-between; gap:1rem; flex-wrap:wrap; }
    h1 { margin:0; }
    .subtitle { color:var(--muted); font-size:.88rem; margin:.2rem 0 0; }
    .tabs { display:flex; gap:.25rem; flex-wrap:wrap; }
    .tab { background:var(--bg); border:1px solid var(--border); border-radius:7px; padding:.35rem .7rem;
      cursor:pointer; color:var(--text); font-size:.82rem; }
    .tab.on { background:var(--brand); color:var(--brand-text); border-color:transparent; }
    .grid { display:grid; grid-template-columns:330px 1fr; gap:1rem; margin-top:1rem; }
    .col { border:1px solid var(--border); border-radius:12px; background:var(--surface); overflow:hidden;
      max-height:74vh; overflow-y:auto; }
    .row { display:flex; flex-direction:column; gap:.25rem; width:100%; text-align:left; background:none;
      border:none; border-bottom:1px solid var(--border); padding:.6rem .8rem; cursor:pointer; color:var(--text); }
    .row:hover { background:var(--bg); }
    .row.on { background:color-mix(in srgb, var(--brand) 10%, var(--surface)); }
    .row.unread .who { font-weight:700; }
    .row-top { display:flex; justify-content:space-between; gap:.5rem; font-size:.88rem; }
    .who { display:inline-flex; align-items:center; gap:.35rem; }
    .dot { width:.5rem; height:.5rem; border-radius:50%; background:var(--border); flex:none; }
    .dot.live { background:var(--success); box-shadow:0 0 0 2px color-mix(in srgb, var(--success) 25%, transparent); }
    .when { color:var(--muted); font-size:.74rem; white-space:nowrap; }
    .preview { color:var(--muted); font-size:.8rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .row-tags { display:flex; gap:.3rem; }
    .tag { font-size:.7rem; background:var(--bg); border:1px solid var(--border); border-radius:99px;
      padding:0 .45rem; color:var(--muted); }
    .tag.warn { background:var(--warning-soft); color:var(--warning); border-color:var(--warning-border); }
    .tag.badge { background:var(--brand); color:var(--brand-text); border-color:transparent; }
    .detail { display:flex; flex-direction:column; }
    .d-head { display:flex; align-items:flex-start; justify-content:space-between; gap:.5rem; flex-wrap:wrap;
      padding:.7rem .9rem; border-bottom:1px solid var(--border); }
    .d-head strong { display:inline-flex; align-items:center; gap:.4rem; }
    .email { font-size:.82rem; margin-left:.4rem; }
    .d-ops { display:flex; gap:.3rem; flex-wrap:wrap; }
    .thread { flex:1; display:flex; flex-direction:column; gap:.5rem; padding:.9rem; background:var(--bg);
      min-height:12rem; }
    .bubble { max-width:78%; display:flex; flex-direction:column; gap:.25rem; border:1px solid var(--border);
      border-radius:12px; padding:.5rem .7rem; background:var(--surface); }
    .bubble.out { align-self:flex-end; background:var(--brand); color:var(--brand-text); border-color:transparent; }
    .bubble.typing { opacity:.75; }
    .body { white-space:pre-wrap; word-break:break-word; font-size:.9rem; }
    .time { font-size:.68rem; opacity:.75; align-self:flex-end; }
    .composer { display:flex; gap:.5rem; align-items:flex-end; padding:.7rem .9rem; border-top:1px solid var(--border); }
    .composer .input { flex:1; }
    .note { margin:0; padding:.8rem .9rem; color:var(--muted); font-size:.8rem; border-top:1px solid var(--border); }
    .muted { color:var(--muted); } .small { font-size:.78rem; } .pad { padding:1rem; }
    .toast { position:fixed; bottom:1rem; left:50%; transform:translateX(-50%); display:flex; align-items:center; gap:.6rem;
      max-width:min(560px, 92vw); background:var(--danger-soft); color:var(--danger);
      border:1px solid var(--danger-border); border-radius:8px; padding:.6rem 1rem; z-index:50; }
    .toast-close { background:none; border:none; color:inherit; cursor:pointer; padding:0 .2rem; font:inherit; }
    .d-who { flex:1; min-width:0; }
    .back { display:none; }
    /* One pane at a time on a phone: the queue, or the open conversation with a way back to it. */
    @media (max-width: 900px) {
      .grid { grid-template-columns:1fr; }
      .grid.has-active .list { display:none; }
      .grid:not(.has-active) .detail { display:none; }
      .back { display:inline-flex; }
    }
  `],
})
export class VisitorChatComponent implements OnInit {
  private api = inject(VisitorChatService);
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
  draft = '';

  readonly waiting = computed(() =>
    this.sessions().reduce((total, s) => total + (s.unreadForStaff > 0 ? 1 : 0), 0));
  readonly onlineCount = computed(() => this.sessions().filter(s => s.visitorOnline).length);

  /** Typing pings are throttled: one every few seconds is enough to keep the dot alive. */
  private readonly typing$ = new Subject<string>();
  /** True while a thread poll is outstanding, so a slow network doesn't stack overlapping polls. */
  private pollInFlight = false;
  private readonly threadEl = viewChild<ElementRef<HTMLElement>>('thread');

  constructor() {
    // Keep the newest message in view whenever the thread grows.
    effect(() => {
      void this.messages().length;
      const el = this.threadEl()?.nativeElement;
      if (el) setTimeout(() => { el.scrollTop = el.scrollHeight; });
    });
    // An error toast clears itself after a few seconds (it can also be dismissed straight away).
    effect(onCleanup => {
      if (!this.error()) return;
      const timer = setTimeout(() => this.error.set(null), ERROR_TOAST_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  isAdmin(): boolean { return this.auth.hasRole('Admin'); }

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
    this.error.set(null);
    this.fetchQueue(() => this.loading.set(false));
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
        // Keep the open conversation's header (online, typing, status) in step with the queue.
        const open = this.active();
        if (open) {
          const fresh = list.find(s => s.id === open.id);
          if (fresh) this.active.set(fresh);
        }
        done?.();
      },
      // A background poll fails quietly (it retries in a few seconds); only a load the user asked
      // for reports the failure, so the toast doesn't keep coming back every poll.
      error: () => { done?.(); if (!silent) this.error.set('Could not load the visitor queue.'); },
    });
  }

  /** Back to the queue — on a phone the queue and the open conversation share one pane. */
  closeDetail(): void {
    this.active.set(null);
    this.messages.set([]);
    this.draft = '';
  }

  open(session: VisitorChatSessionView): void {
    this.error.set(null);
    this.draft = '';
    this.active.set(session);
    this.messages.set([]);
    this.api.open(session.id).subscribe({
      next: thread => this.apply(thread, true),
      error: () => this.error.set('Could not open that conversation.'),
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
    this.messages.update(current => replace ? thread.messages : appendNew(current, thread.messages));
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
        if (this.active()?.id === session.id) this.messages.update(current => appendNew(current, [message]));
        this.refreshQueue();
      },
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.error.set(e.error?.error ?? 'Could not send that reply.');
      },
    });
  }

  onTyping(session: VisitorChatSessionView): void {
    if (this.draft.trim()) this.typing$.next(session.id);
  }

  setStatus(session: VisitorChatSessionView, status: VisitorChatStatus): void {
    if (status === 'blocked' && !confirm('Block this visitor? They will not be able to send anything else.')) return;
    this.error.set(null);
    this.api.setStatus(session.id, status).subscribe({
      next: () => this.load(),
      error: () => this.error.set('Could not update that conversation.'),
    });
  }

  remove(session: VisitorChatSessionView): void {
    if (!confirm('Delete this conversation and everything in it? This cannot be undone.')) return;
    this.error.set(null);
    this.api.remove(session.id).subscribe({
      next: () => { this.active.set(null); this.messages.set([]); this.load(); },
      error: () => this.error.set('Could not delete that conversation.'),
    });
  }
}
