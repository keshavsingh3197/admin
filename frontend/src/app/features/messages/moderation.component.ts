import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ChatService } from '../../core/services/chat.service';
import { CallService, formatDuration } from '../../core/services/call.service';
import { AdminBlock, AdminConversation, Message } from '../../core/models/chat.models';
import { AdminCall } from '../../core/models/call.models';

type ModTab = 'conversations' | 'blocks' | 'calls';

@Component({
  selector: 'app-messages-moderation',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="mod">
      <header class="head">
        <div>
          <h1 class="page-title">Chat moderation</h1>
          <p class="subtitle">Review team conversations, spam reports and the call log.</p>
        </div>
        <div class="tabs" role="tablist" aria-label="Moderation sections" (keydown)="onTabKey($event)">
          @for (t of tabs; track t.key) {
            <button type="button" role="tab" class="tab" [id]="'mod-tab-' + t.key" [class.on]="tab() === t.key"
                    [attr.aria-selected]="tab() === t.key" [attr.aria-controls]="'mod-panel'"
                    [tabindex]="tab() === t.key ? 0 : -1" (click)="select(t.key)">{{ t.label }}</button>
          }
        </div>
      </header>

      @if (error(); as msg) {
        <div class="banner" role="alert">
          <span class="grow">⚠️ {{ msg }}</span>
          <button type="button" class="btn-sm btn-secondary" (click)="retry()">Retry</button>
          <button type="button" class="icon-btn" aria-label="Dismiss message" (click)="error.set(null)">✕</button>
        </div>
      }
      <p class="sr-only" aria-live="polite">{{ liveStatus() }}</p>

      <section id="mod-panel" role="tabpanel" [attr.aria-labelledby]="'mod-tab-' + tab()" [attr.aria-busy]="loading()">
      @if (tab() === 'conversations') {
        <label class="chk"><input type="checkbox" [(ngModel)]="flaggedOnly" (ngModelChange)="loadConversations()" /> Show only spam-flagged</label>
        <div class="grid">
          <div class="col" role="list" aria-label="Conversations">
            @for (c of conversations(); track c.id) {
              <button type="button" role="listitem" class="row" [class.on]="c.id === activeId()"
                      [attr.aria-current]="c.id === activeId() ? 'true' : null" (click)="openThread(c.id)">
                <span class="names">{{ c.participantNames.join(' ↔ ') }}</span>
                <span class="tags">
                  @if (c.flaggedSpam) { <span class="badge danger">Spam</span> }
                  <span class="badge neutral">{{ c.status }}</span>
                  <span class="count">{{ c.messageCount }} msg</span>
                </span>
              </button>
            }
            @if (loading() && !conversations().length) { <p class="muted pad" role="status">Loading conversations…</p> }
            @else if (!conversations().length) { <p class="muted pad">{{ flaggedOnly ? 'No spam-flagged conversations.' : 'No conversations.' }}</p> }
          </div>
          <div class="col thread" aria-live="polite">
            @if (activeId()) {
              @if (threadLoading()) { <p class="muted pad" role="status">Loading messages…</p> }
              @for (m of messages(); track m.id) {
                <div class="msg">
                  <div class="msg-top"><span class="sender">{{ m.senderUserId }}</span><span class="time">{{ m.sentAt | date:'short' }}</span></div>
                  @if (m.deleted) { <em class="deleted">removed</em> }
                  @else {
                    @if (m.body) { <span class="body">{{ m.body }}</span> }
                    @if (m.attachment) { <span class="attach">📎 {{ m.attachment.fileName }}</span> }
                    <button type="button" class="del" [disabled]="deletingId() === m.id" (click)="deleteMessage(m)"
                            [attr.aria-label]="'Delete message sent ' + (m.sentAt | date:'short')">Delete</button>
                  }
                </div>
              }
              @if (!messages().length && !threadLoading()) { <p class="muted pad">No messages.</p> }
            } @else { <p class="muted pad">Select a conversation to review its messages.</p> }
          </div>
        </div>
      } @else if (tab() === 'blocks') {
        <div class="table-wrap card-flush">
          <table class="tbl">
            <caption class="sr-only">Blocks and spam reports</caption>
            <thead><tr><th scope="col">Blocker</th><th scope="col">Blocked</th><th scope="col">Reason</th><th scope="col">When</th></tr></thead>
            <tbody>
              @for (b of blocks(); track $index) {
                <tr><td>{{ b.blockerName }}</td><td>{{ b.blockedName }}</td>
                  <td><span class="badge" [class.danger]="b.reason === 'spam'" [class.neutral]="b.reason !== 'spam'">{{ b.reason }}</span></td>
                  <td class="nowrap">{{ b.createdAt | date:'short' }}</td></tr>
              }
              @if (!blocks().length) {
                <tr><td colspan="4" class="muted center">{{ loading() ? 'Loading…' : 'No blocks or spam reports.' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <!-- Call log: who called whom and for how long. Calls are peer-to-peer and end-to-end
             encrypted, so there is no audio to review — only these records. -->
        <p class="banner info note">🔒 Audio and video are peer-to-peer and end-to-end encrypted — never recorded. This is the call log only.</p>
        <div class="table-wrap card-flush">
          <table class="tbl">
            <caption class="sr-only">Call log</caption>
            <thead><tr><th scope="col">Call</th><th scope="col">Participants</th><th scope="col">Kind</th><th scope="col">State</th><th scope="col">Started</th><th scope="col" class="num">Duration</th></tr></thead>
            <tbody>
              @for (c of calls(); track c.callId) {
                <tr>
                  <td>{{ c.title }}</td>
                  <td>{{ c.participantNames.join(', ') }}
                    @if (c.participantCount > 2) { <span class="count">({{ c.participantCount }})</span> }</td>
                  <td class="nowrap">{{ c.media === 'video' ? '📹 Video' : '📞 Audio' }}</td>
                  <td><span class="badge" [ngClass]="callTone(c.endReason ?? c.state)">{{ c.endReason ?? c.state }}</span></td>
                  <td class="nowrap">{{ c.startedAt | date:'short' }}</td>
                  <td class="num">{{ c.durationSeconds ? duration(c.durationSeconds) : '—' }}</td>
                </tr>
              }
              @if (!calls().length) {
                <tr><td colspan="6" class="muted center">{{ loading() ? 'Loading…' : 'No calls yet.' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
      }
      </section>
    </div>
  `,
  styles: [`
    .mod { padding: var(--space-5); max-width: var(--content-max); margin: 0 auto; }
    .head { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: var(--space-3); margin-bottom: var(--space-3); }
    .subtitle { margin: var(--space-1) 0 0; }
    .tabs { display: flex; gap: var(--space-1); padding: 3px; background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--radius-md); }
    .tab { background: transparent; border: 0; border-radius: var(--radius-sm); padding: .35rem .8rem; min-height: 2rem; cursor: pointer; color: var(--muted); font-size: var(--text-sm); font-weight: 500; }
    .tab:hover { color: var(--text); }
    .tab.on { background: var(--surface); color: var(--text-strong); box-shadow: var(--shadow-sm); font-weight: 600; }
    .tab:focus-visible, .row:focus-visible { outline: none; box-shadow: inset var(--focus-ring); }
    .banner { margin-bottom: var(--space-3); }
    .chk { display: inline-flex; align-items: center; gap: .4rem; margin: var(--space-2) 0 var(--space-3); color: var(--muted); font-size: var(--text-base); }
    .grid { display: grid; grid-template-columns: 360px 1fr; gap: var(--space-4); }
    .col { border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-sm); max-height: 70vh; overflow-y: auto; }
    .row { display: flex; flex-direction: column; gap: .3rem; width: 100%; text-align: left; background: none; border: none; border-bottom: 1px solid var(--border); padding: .65rem .85rem; cursor: pointer; color: var(--text); font: inherit; }
    .row:hover { background: var(--surface-2); } .row.on { background: var(--brand-soft); box-shadow: inset 3px 0 0 var(--brand); }
    .names { font-weight: 600; font-size: var(--text-base); }
    .tags { display: flex; align-items: center; gap: .4rem; }
    .badge { text-transform: capitalize; }
    .count { font-size: var(--text-xs); color: var(--muted); }
    .thread { padding: var(--space-3) var(--space-4); }
    .msg { border-bottom: 1px solid var(--border); padding: .6rem 0; display: flex; flex-direction: column; gap: .25rem; }
    .msg:last-child { border-bottom: 0; }
    .msg-top { display: flex; justify-content: space-between; gap: var(--space-2); font-size: var(--text-xs); color: var(--muted); }
    .sender { font-family: var(--font-mono); overflow: hidden; text-overflow: ellipsis; }
    .body { white-space: pre-wrap; word-break: break-word; font-size: var(--text-base); }
    .attach { font-size: var(--text-sm); color: var(--muted); }
    .del { align-self: flex-start; background: transparent; border: 1px solid var(--danger-border); color: var(--danger); border-radius: var(--radius-sm); padding: .2rem .55rem; cursor: pointer; font-size: var(--text-xs); }
    .del:hover:not(:disabled) { background: var(--danger-soft); }
    .del:disabled { opacity: .5; cursor: default; }
    .deleted { color: var(--muted); }
    .tbl thead th { position: sticky; top: 0; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .nowrap { white-space: nowrap; }
    .center { text-align: center; padding: var(--space-5); }
    .pad { padding: var(--space-4); }
    .note { font-size: var(--text-sm); }
    @media (max-width: 720px) {
      .mod { padding: var(--space-4); }
      .grid { grid-template-columns: 1fr; }
      .col { max-height: 50vh; }
      .tabs { width: 100%; overflow-x: auto; }
      .tab { flex: 1; white-space: nowrap; }
    }
  `],
})
export class MessagesModerationComponent implements OnInit {
  private chat = inject(ChatService);
  private callsApi = inject(CallService);

  readonly tabs: { key: ModTab; label: string }[] = [
    { key: 'conversations', label: 'Conversations' },
    { key: 'blocks', label: 'Blocks & reports' },
    { key: 'calls', label: 'Calls' },
  ];

  tab = signal<ModTab>('conversations');
  conversations = signal<AdminConversation[]>([]);
  activeId = signal<string | null>(null);
  messages = signal<Message[]>([]);
  blocks = signal<AdminBlock[]>([]);
  calls = signal<AdminCall[]>([]);
  error = signal<string | null>(null);
  loading = signal(false);
  threadLoading = signal(false);
  deletingId = signal<string | null>(null);
  liveStatus = signal('');
  flaggedOnly = false;

  duration = formatDuration;

  ngOnInit(): void { this.loadConversations(); }

  select(key: ModTab): void {
    if (key === 'conversations') this.loadConversations();
    else if (key === 'blocks') this.loadBlocks();
    else this.loadCalls();
  }

  /** Arrow keys move between tabs, as the ARIA tabs pattern expects. */
  onTabKey(event: KeyboardEvent): void {
    const keys = this.tabs.map(t => t.key);
    const i = keys.indexOf(this.tab());
    let next = -1;
    if (event.key === 'ArrowRight') next = (i + 1) % keys.length;
    else if (event.key === 'ArrowLeft') next = (i - 1 + keys.length) % keys.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = keys.length - 1;
    if (next < 0) return;
    event.preventDefault();
    this.select(keys[next]);
    setTimeout(() => document.getElementById('mod-tab-' + keys[next])?.focus());
  }

  retry(): void {
    this.error.set(null);
    this.select(this.tab());
  }

  callTone(state: string): string {
    switch (state) {
      case 'failed': case 'disconnected': return 'danger';
      case 'missed': case 'declined': case 'timeout': return 'warn';
      case 'completed': return 'ok';
      case 'active': case 'ringing': return 'info';
      default: return 'neutral';
    }
  }

  loadConversations(): void {
    this.tab.set('conversations');
    this.loading.set(true);
    this.chat.adminConversations(this.flaggedOnly).subscribe({
      next: c => { this.conversations.set(c); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set('Could not load conversations.'); },
    });
  }

  openThread(id: string): void {
    this.activeId.set(id);
    this.threadLoading.set(true);
    this.chat.adminMessages(id).subscribe({
      next: m => { this.messages.set(m); this.threadLoading.set(false); },
      error: () => { this.threadLoading.set(false); this.error.set('Could not load messages.'); },
    });
  }

  deleteMessage(m: Message): void {
    if (!confirm('Delete this message? The content and any attachment will be removed.')) return;
    this.deletingId.set(m.id);
    this.chat.adminDeleteMessage(m.id).subscribe({
      next: () => {
        this.deletingId.set(null);
        this.liveStatus.set('Message deleted.');
        if (this.activeId()) this.openThread(this.activeId()!);
      },
      error: () => { this.deletingId.set(null); this.error.set('Could not delete the message.'); },
    });
  }

  loadBlocks(): void {
    this.tab.set('blocks');
    this.loading.set(true);
    this.chat.adminBlocks().subscribe({
      next: b => { this.blocks.set(b); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set('Could not load blocks.'); },
    });
  }

  loadCalls(): void {
    this.tab.set('calls');
    this.loading.set(true);
    this.callsApi.adminCalls().subscribe({
      next: c => { this.calls.set(c); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set('Could not load the call log.'); },
    });
  }
}
