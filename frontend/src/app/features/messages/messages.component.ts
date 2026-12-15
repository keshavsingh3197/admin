import {
  AfterViewChecked, ChangeDetectionStrategy, Component, ElementRef, HostListener, OnDestroy, ViewChild,
  computed, effect, inject, signal, untracked,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { ChatService } from '../../core/services/chat.service';
import { AuthService } from '../../core/services/auth.service';
import { CallService, formatDuration } from '../../core/services/call.service';
import { UsersService } from '../../core/services/users.service';
import {
  Attachment, ChatVisibility, Conversation, ConversationMember, DirectoryUser, Message, PresenceState,
} from '../../core/models/chat.models';
import { CallMedia, CallSummary } from '../../core/models/call.models';
import { I18nService } from '../../core/services/i18n.service';
import { LocaleFormat } from '../inbox/locale-format';

/** How long a transient error toast stays up before clearing itself, in milliseconds. */
const ERROR_TOAST_MS = 6_000;

@Component({
  selector: 'app-messages',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="chat" [class.reading]="!!active()">
      <!-- Left: conversation list -->
      <aside class="side" [attr.aria-label]="t('admin.visitorChat.conversations')">
        <div class="side-head">
          <h1>{{ t('admin.contact.messages') }}</h1>
          <div class="vis-toggle" role="group" [attr.aria-label]="t('admin.messages.visibilityAria')"
               [title]="t('admin.messages.visibilityTitle')">
            <button type="button" class="vis-btn" [class.active]="visibility() === 'everyone'" [attr.aria-pressed]="visibility() === 'everyone'"
                    (click)="setVisibility('everyone')"><span aria-hidden="true">🌐</span> {{ t('admin.messages.everyone') }}</button>
            <button type="button" class="vis-btn" [class.active]="visibility() === 'family'" [attr.aria-pressed]="visibility() === 'family'"
                    (click)="setVisibility('family')"><span aria-hidden="true">👪</span> {{ t('admin.notes.category.family') }}</button>
          </div>
          <div class="side-actions">
            <button type="button" class="btn primary sm" (click)="openDirectory($event)">＋ {{ t('admin.messages.newChat') }}</button>
            <button type="button" class="btn secondary sm" (click)="openGroupBuilder($event)" [title]="t('admin.messages.createGroup')"><span aria-hidden="true">👪</span> {{ t('admin.messages.group') }}</button>
          </div>
        </div>

        @if (requests().length) {
          <div class="reqs">
            <div class="reqs-title">{{ t('admin.messages.requests') }}</div>
            @for (c of requests(); track c.id) {
              <div class="chat-req">
                <span class="who"><span class="dot" [class]="presenceOf(c)" aria-hidden="true"></span>{{ c.partnerName }}</span>
                <div class="req-actions">
                  <button type="button" class="btn primary xs" (click)="accept(c)" [attr.aria-label]="t('admin.messages.acceptFrom', { name: c.partnerName })">{{ t('admin.messages.accept') }}</button>
                  <button type="button" class="btn secondary xs" (click)="decline(c)" [attr.aria-label]="t('admin.messages.declineFrom', { name: c.partnerName })">{{ t('admin.call.decline') }}</button>
                  <button type="button" class="btn danger xs" (click)="block(c)" [attr.aria-label]="t('admin.messages.blockNamed', { name: c.partnerName })">{{ t('admin.visitorChat.block') }}</button>
                </div>
              </div>
            }
          </div>
        }

        <div class="list">
          @for (c of threads(); track c.id) {
            <button type="button" class="conv" [class.active]="c.id === activeId()" (click)="openConversation(c)"
                    [attr.aria-current]="c.id === activeId() ? 'true' : null">
              <span class="dot" [class]="presenceOf(c)" aria-hidden="true"></span>
              <span class="conv-main">
                <span class="conv-top"><span class="conv-name">{{ c.isGroup ? '👪 ' : '' }}{{ c.partnerName }}</span>
                  @if (!c.isGroup) { <span class="sr-only">({{ presenceLabel(presenceOf(c)) }})</span> }
                  @if (c.unreadCount) { <span class="unread" aria-hidden="true">{{ c.unreadCount }}</span><span class="sr-only">, {{ t('admin.contact.unreadCount', { count: fmt.number(c.unreadCount) }) }}</span> }</span>
                <span class="conv-prev">{{ c.status === 'pending' && c.isInitiator ? t('admin.messages.requestSent') : (c.lastMessagePreview || t('admin.messages.noMessagesYet')) }}</span>
              </span>
            </button>
          }
          @if (listLoading() && !conversations().length) {
            <div class="pad sk-list" role="status"><span class="sr-only">{{ t('admin.moderation.loadingConversations') }}</span>
              @for (i of [1, 2, 3, 4]; track i) { <div class="skeleton sk"></div> }
            </div>
          } @else if (!threads().length && !requests().length) {
            <div class="empty"><span class="empty-ico" aria-hidden="true">💬</span>
              <span>{{ t('admin.messages.noConversations') }}</span>
              <button type="button" class="btn primary sm" (click)="openDirectory($event)">{{ t('admin.messages.startChat') }}</button>
            </div>
          }
        </div>
      </aside>

      <!-- Right: active thread -->
      <section class="thread-pane" [attr.aria-label]="t('admin.visitorChat.conversation')">
        @if (active(); as a) {
          <header class="t-head">
            <button type="button" class="icon-btn back" (click)="closeConversation()" [attr.aria-label]="t('admin.messages.backToConversations')">←</button>
            <span class="who"><span class="dot" [class]="presenceOf(a)" aria-hidden="true"></span>
              <h2 class="t-name">{{ a.isGroup ? '👪 ' : '' }}{{ a.partnerName }}</h2>
              @if (a.isGroup) {
                <button class="pstate link" type="button" (click)="membersOpen.set(!membersOpen())"
                        [attr.aria-expanded]="membersOpen()" [title]="t('admin.messages.groupMembers')">{{ t('admin.messages.membersCount', { count: fmt.number(a.participants?.length ?? 0) }) }}</button>
              } @else {
                <span class="pstate">{{ presenceLabel(presenceOf(a)) }}</span>
              }</span>
            <span class="t-tools">
              @if (a.status === 'accepted') {
                <button type="button" class="btn primary xs" [disabled]="calls.busy()" (click)="startCall(a)"
                        [attr.aria-label]="t('admin.messages.audioCallWith', { name: a.partnerName })" [title]="t('admin.messages.audioCall')"><span aria-hidden="true">📞</span> {{ t('admin.moderation.call') }}</button>
                <button type="button" class="btn primary xs" [disabled]="calls.busy()" (click)="startCall(a, 'video')"
                        [attr.aria-label]="t('admin.messages.videoCallWith', { name: a.partnerName })" [title]="t('admin.messages.videoCall')"><span aria-hidden="true">📹</span> {{ t('admin.meetings.video') }}</button>
              }
              @if (a.isGroup) {
                @if (isOwner(a)) {
                  <button type="button" class="btn secondary xs" (click)="renameGroup(a)">{{ t('admin.messages.rename') }}</button>
                }
                <button type="button" class="btn danger xs" (click)="leaveGroup(a)">{{ t('admin.call.leave') }}</button>
              } @else {
                <button type="button" class="btn secondary xs" (click)="block(a)">{{ t('admin.visitorChat.block') }}</button>
                <button type="button" class="btn danger xs" (click)="reportSpam(a)">{{ t('admin.messages.reportSpam') }}</button>
              }
            </span>
          </header>

          @if (a.isGroup && membersOpen()) {
            <div class="members">
              @for (m of a.participants ?? []; track m.id) {
                <span class="member">
                  <span class="dot" [class]="chat.presence()[m.id] ?? m.presence" aria-hidden="true"></span>{{ m.displayName }}
                  @if (m.isOwner) { <em class="tag">{{ t('admin.call.host') }}</em> }
                  @if (isOwner(a) && !m.isOwner) {
                    <button class="mini-btn" type="button" (click)="removeMember(a, m)" [title]="t('admin.messages.remove')"
                            [attr.aria-label]="t('admin.messages.removeFromGroup', { name: m.displayName })">✕</button>
                  }
                </span>
              }
              <button type="button" class="btn secondary xs" (click)="openAddMembers(a, $event)">＋ {{ t('admin.messages.addPeople') }}</button>
            </div>
          }

          <div class="thread" #thread role="log" [attr.aria-label]="t('admin.contact.messages')" [attr.aria-busy]="threadLoading()">
            @if (threadLoading() && !messages().length) { <p class="muted center" role="status">{{ t('admin.moderation.loadingMessages') }}</p> }
            @else if (!messages().length) { <p class="muted center">{{ t('admin.messages.sayHello') }}</p> }
            @for (m of messages(); track m.id) {
              @if (m.systemKind) {
                <div class="system-row"><span class="system">{{ m.body }}</span></div>
              } @else {
              <div class="bubble-row" [class.mine]="isMine(m)">
                <div class="bubble" [class.mine]="isMine(m)" [class.call-bubble]="!!m.call">
                  @if (a.isGroup && !isMine(m) && m.senderName) {
                    <span class="sender">{{ m.senderName }}</span>
                  }
                  @if (m.deleted) { <em class="deleted">{{ t('admin.messages.messageRemoved') }}</em> }
                  @else if (m.call; as c) {
                    <span class="call-line">{{ callIcon(c) }} {{ callText(m, c) }}</span>
                    @if (c.participants?.length) {
                      <span class="call-breakdown">
                        @for (p of c.participants; track p.name) {
                          <span class="cb-row">{{ p.name }} — {{ duration(p.seconds) }}</span>
                        }
                      </span>
                    }
                  }
                  @else {
                    @if (m.forwarded) { <span class="fwd-tag">↪ {{ t('admin.messages.forwarded') }}</span> }
                    @if (m.body) { <span class="body">{{ m.body }}</span> }
                    @if (m.attachment; as att) {
                      @if (isImage(att)) {
                        <button type="button" class="att-img-btn" (click)="downloadAttachment(m)" [attr.aria-label]="t('admin.messages.downloadNamed', { name: att.fileName })">
                          <img class="att-img" [src]="mediaUrl(m)" alt="{{ att.fileName }}" loading="lazy" decoding="async" /></button>
                      } @else if (isAudio(att)) {
                        <audio class="att-audio" [src]="mediaUrl(m)" preload="metadata" controls></audio>
                      } @else if (isVideo(att)) {
                        <video class="att-video" [src]="mediaUrl(m)" preload="metadata" controls></video>
                      } @else {
                        <button type="button" class="attach" (click)="downloadAttachment(m)"><span aria-hidden="true">📎</span> {{ att.fileName }}</button>
                      }
                      <div class="msg-tools">
                        <button class="mini-btn" type="button" (click)="openForward(m, $event)" [title]="t('admin.messages.forward')" [attr.aria-label]="t('admin.messages.forwardAria')">↪</button>
                        <button class="mini-btn" type="button" (click)="shareAttachment(m)" [title]="t('admin.messages.copyShareLink')" [attr.aria-label]="t('admin.messages.copyShareLinkAria')">🔗</button>
                      </div>
                    } @else {
                      <div class="msg-tools">
                        <button class="mini-btn" type="button" (click)="openForward(m, $event)" [title]="t('admin.messages.forward')" [attr.aria-label]="t('admin.messages.forwardAria')">↪</button>
                      </div>
                    }
                  }
                  <span class="time">{{ fmt.date(m.sentAt, 'time') }}@if (isMine(m)) { <span class="rcpt" [attr.aria-label]="t(m.readAt ? 'admin.messages.read' : 'admin.messages.sent')">{{ m.readAt ? '✓✓' : '✓' }}</span> }</span>
                </div>
              </div>
              }
            }
            @if (typingLabel(); as label) {
              <div class="typing" aria-live="polite">{{ label }}</div>
            }
          </div>

          @if (a.status === 'declined') {
            <div class="closed" role="status">{{ t('admin.messages.closed') }}</div>
          } @else if (a.status === 'pending' && !a.isInitiator) {
            <div class="accept-bar">
              <span>{{ t('admin.messages.wantsToChat', { name: a.partnerName }) }}</span>
              <button type="button" class="btn primary xs" (click)="accept(a)">{{ t('admin.messages.accept') }}</button>
              <button type="button" class="btn secondary xs" (click)="decline(a)">{{ t('admin.call.decline') }}</button>
              <button type="button" class="btn danger xs" (click)="block(a)">{{ t('admin.visitorChat.block') }}</button>
            </div>
          } @else {
            <form class="composer" (ngSubmit)="sendMessage()">
              @if (file()) { <span class="file-chip"><span aria-hidden="true">📎</span> {{ file()!.name }}
                <button type="button" (click)="clearFile()" [attr.aria-label]="t('admin.messages.removeAttachment', { name: file()!.name })">✕</button></span> }
              <button type="button" class="icon-btn" (click)="attach.click()" [title]="t('admin.messages.attach')" [attr.aria-label]="t('admin.messages.attach')">📎</button>
              <input #attach type="file" hidden (change)="onFile($event)">
              <button type="button" class="icon-btn" [class.recording]="recording()" [disabled]="sending() && !recording()" (click)="toggleVoice()"
                      [attr.aria-pressed]="recording()" [attr.aria-label]="t(recording() ? 'admin.messages.stopRecording' : 'admin.messages.recordVoice')"
                      [title]="t(recording() ? 'admin.messages.stopRecording' : 'admin.messages.recordVoice')">{{ recording() ? '⏹️' : '🎙️' }}</button>
              @if (recording()) { <span class="rec-label" role="status">{{ t('admin.messages.recording') }}</span> }
              <input class="input" [placeholder]="t('admin.messages.typePlaceholder')" [(ngModel)]="draft" name="draft"
                     [attr.aria-label]="t('admin.messages.messageTo', { name: a.partnerName })" autocomplete="off" (ngModelChange)="onDraftChanged()" />
              <button class="btn primary" type="submit" [class.btn-spin]="sending()" [disabled]="(!draft.trim() && !file()) || sending()">{{ t('common.actions.send') }}</button>
            </form>
          }
        } @else {
          <div class="placeholder">
            <span class="empty-ico" aria-hidden="true">💬</span>
            <p>{{ t('admin.messages.selectHint') }}</p>
            @if (!chat.connected()) { <p class="muted sm" role="status">{{ t('admin.call.connecting') }}</p> }
          </div>
        }
      </section>
    </div>

    @if (error(); as msg) {
      <div class="toast" role="alert"><span>{{ msg }}</span>
        @if (listFailed()) { <button type="button" class="toast-btn" (click)="retryList()">{{ t('common.actions.retry') }}</button> }
        <button type="button" class="toast-btn" [attr.aria-label]="t('admin.common.dismissMessage')" (click)="error.set(null)">✕</button></div>
    }
    @if (notice()) { <div class="toast info" role="status">{{ notice() }}</div> }

    <!-- Directory picker -->
    @if (directoryOpen()) {
      <div class="overlay" (click)="closeDirectory()">
        <div class="panel" role="dialog" aria-modal="true" aria-labelledby="dir-title" (click)="$event.stopPropagation()">
          <header class="p-head"><h2 class="p-title" id="dir-title">{{ t('admin.messages.startChat') }}</h2>
            <button #dialogClose type="button" class="icon-btn" (click)="closeDirectory()" [attr.aria-label]="t('common.actions.close')">✕</button></header>
          <div class="p-body">
            @for (u of directory(); track u.id) {
              <button type="button" class="dir-row" (click)="startChat(u)">
                <span class="dot" [class]="u.presence" aria-hidden="true"></span>{{ u.displayName }}
                <span class="sr-only">({{ presenceLabel(u.presence) }})</span>
              </button>
            }
            @if (directoryLoading()) { <p class="muted pad" role="status">{{ t('admin.messages.loadingPeople') }}</p> }
            @else if (!directory().length) { <p class="muted pad">{{ t('admin.messages.noOneToChat') }}</p> }
          </div>
        </div>
      </div>
    }

    <!-- Group builder: also used to add people to an existing group -->
    @if (groupMode(); as mode) {
      <div class="overlay" (click)="closeGroupBuilder()">
        <div class="panel" role="dialog" aria-modal="true" aria-labelledby="grp-title" (click)="$event.stopPropagation()">
          <header class="p-head">
            <h2 class="p-title" id="grp-title">{{ t(mode === 'create' ? 'admin.messages.newGroup' : 'admin.messages.addPeople') }}</h2>
            <button #dialogClose type="button" class="icon-btn" (click)="closeGroupBuilder()" [attr.aria-label]="t('common.actions.close')">✕</button>
          </header>
          <div class="p-body">
            @if (mode === 'create') {
              <div class="pad">
                <label class="f-label" for="grp-name">{{ t('admin.messages.groupName') }} <span class="req" aria-hidden="true">*</span></label>
                <input id="grp-name" class="input wide" [placeholder]="t('admin.messages.groupNamePlaceholder')" [(ngModel)]="groupTitle" name="groupTitle" maxlength="80" required />
              </div>
            }
            <div role="group" [attr.aria-label]="t(mode === 'create' ? 'admin.messages.members' : 'admin.messages.peopleToAdd')">
              @for (u of directory(); track u.id) {
                <button type="button" class="dir-row" (click)="togglePick(u)" [attr.aria-pressed]="picked().includes(u.id)">
                  <span class="pick" [class.on]="picked().includes(u.id)" aria-hidden="true">{{ picked().includes(u.id) ? '☑' : '☐' }}</span>
                  <span class="dot" [class]="u.presence" aria-hidden="true"></span>{{ u.displayName }}
                </button>
              }
            </div>
            @if (directoryLoading()) { <p class="muted pad" role="status">{{ t('admin.messages.loadingPeople') }}</p> }
            @else if (!directory().length) { <p class="muted pad">{{ t('admin.messages.nobodyToAdd') }}</p> }
          </div>
          <footer class="p-foot">
            <span class="muted sm" aria-live="polite">{{ t('admin.common.selectedCount', { count: fmt.number(picked().length) }) }}</span>
            <button type="button" class="btn primary sm" [class.btn-spin]="groupBusy()"
                    [disabled]="!picked().length || (mode === 'create' && !groupTitle.trim()) || groupBusy()"
                    (click)="submitGroup()">{{ t(mode === 'create' ? 'admin.messages.createGroupBtn' : 'common.actions.add') }}</button>
          </footer>
        </div>
      </div>
    }

    @if (forwardTarget(); as fm) {
      <div class="overlay" (click)="closeForward()">
        <div class="panel" role="dialog" aria-modal="true" aria-labelledby="fwd-title" (click)="$event.stopPropagation()">
          <header class="p-head"><h2 class="p-title" id="fwd-title">{{ t('admin.messages.forwardTo') }}</h2>
            <button #dialogClose type="button" class="icon-btn" (click)="closeForward()" [attr.aria-label]="t('common.actions.close')">✕</button></header>
          <div class="p-body">
            @for (c of threads(); track c.id) {
              <button type="button" class="dir-row" (click)="forwardTo(c)">
                <span class="dot" [class]="presenceOf(c)" aria-hidden="true"></span>{{ c.partnerName }}
              </button>
            }
            @if (!threads().length) { <p class="muted pad">{{ t('admin.messages.noForwardTargets') }}</p> }
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .chat { display: grid; grid-template-columns: 300px 1fr; gap: 1rem; height: calc(100vh - 120px); padding: 1.5rem; }
    .side, .thread-pane { box-shadow: var(--shadow-sm); }
    .side { display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); overflow: hidden; }
    .side-head { display: flex; align-items: center; justify-content: space-between; gap: .5rem; padding: .75rem 1rem; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
    .side-head h1 { margin: 0; font-size: var(--text-lg); }
    .side-actions { display: flex; gap: .4rem; width: 100%; }
    .side-actions .btn { flex: 1; justify-content: center; }
    .conv:focus-visible, .dir-row:focus-visible, .vis-btn:focus-visible, .btn:focus-visible, .icon-btn:focus-visible, .mini-btn:focus-visible, .att-img-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .sk-list { display: grid; gap: .5rem; } .sk { height: 44px; }
    .empty-ico { font-size: 2rem; }
    .center { text-align: center; margin: auto; }
    .t-name { margin: 0; font-size: var(--text-md); }
    .back { display: none; }
    .att-img-btn { padding: 0; border: 0; background: none; cursor: pointer; border-radius: 8px; }
    .rec-label { color: var(--danger); font-size: var(--text-sm); font-weight: 600; }
    .f-label { display: block; font-size: var(--text-sm); color: var(--muted); margin-bottom: .3rem; }
    .req { color: var(--danger); }
    .dir-row[aria-pressed='true'] { background: var(--brand-soft); }
    .toast { display: flex; align-items: center; gap: .6rem; }
    .toast-btn { background: none; border: 1px solid currentColor; color: inherit; border-radius: 6px; padding: .1rem .45rem; cursor: pointer; font-size: var(--text-xs); }
    .vis-toggle { display: inline-flex; border: 1px solid var(--border); border-radius: 99px; overflow: hidden; }
    .vis-btn { border: none; background: var(--bg); color: var(--muted); padding: .3rem .6rem; font-size: .75rem; cursor: pointer; }
    .vis-btn.active { background: var(--brand); color: var(--brand-text); }
    .reqs { padding: .5rem; border-bottom: 1px solid var(--border); background: color-mix(in srgb, var(--brand) 6%, var(--surface)); }
    .reqs-title { font-size: .75rem; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; margin: .1rem .25rem .4rem; }
    .chat-req { display: flex; flex-direction: column; gap: .35rem; padding: .4rem; }
    .req-actions { display: flex; gap: .3rem; }
    .list { flex: 1; overflow: auto; }
    .conv { display: flex; align-items: center; gap: .6rem; width: 100%; text-align: left; background: none; border: none; border-bottom: 1px solid var(--border); padding: .65rem .8rem; cursor: pointer; color: var(--text); }
    .conv:hover { background: var(--bg); }
    .conv.active { background: var(--brand-soft); box-shadow: inset 3px 0 0 var(--brand); }
    .conv-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: .1rem; }
    .conv-top { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
    .conv-name { font-weight: 600; font-size: .9rem; }
    .conv-prev { color: var(--muted); font-size: .8rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .unread { background: var(--brand); color: var(--brand-text); border-radius: 99px; font-size: .7rem; padding: .05rem .4rem; }
    .dot { width: 9px; height: 9px; border-radius: 50%; flex: none; background: var(--faint); }
    .dot.online { background: var(--success); } .dot.idle { background: var(--warning); } .dot.offline { background: var(--faint); }
    .thread-pane { display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); overflow: hidden; }
    .t-head { display: flex; align-items: center; justify-content: space-between; gap: .5rem; flex-wrap: wrap; padding: .6rem 1rem; border-bottom: 1px solid var(--border); }
    .who { display: inline-flex; align-items: center; gap: .5rem; }
    .pstate { color: var(--muted); font-size: .78rem; text-transform: capitalize; }
    .t-tools { display: flex; gap: .4rem; flex-wrap: wrap; }
    .thread { flex: 1; overflow: auto; padding: 1rem; display: flex; flex-direction: column; gap: .5rem; background: var(--bg); }
    .bubble-row { display: flex; }
    .bubble-row.mine { justify-content: flex-end; }
    .bubble { max-width: 70%; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: .5rem .7rem; display: flex; flex-direction: column; gap: .25rem; }
    .bubble.mine { background: var(--brand); color: var(--brand-text); border-color: transparent; }
    .body { white-space: pre-wrap; word-break: break-word; font-size: .9rem; }
    .attach { background: color-mix(in srgb, currentColor 10%, transparent); border: none; border-radius: 6px; padding: .25rem .5rem; cursor: pointer; font-size: .82rem; color: inherit; text-align: left; }
    .att-img { max-width: 100%; max-height: 220px; border-radius: 8px; cursor: pointer; display: block; }
    .att-audio { max-width: 100%; }
    .att-video { max-width: 100%; max-height: 260px; border-radius: 8px; display: block; }
    .pstate.link { background: none; border: none; color: var(--brand); cursor: pointer; padding: 0; font-size: .78rem; }
    .members { display: flex; flex-wrap: wrap; gap: .4rem; align-items: center; padding: .5rem 1rem;
               border-bottom: 1px solid var(--border); background: var(--bg); }
    .member { display: inline-flex; align-items: center; gap: .3rem; font-size: .8rem;
              background: var(--surface); border: 1px solid var(--border); border-radius: 99px; padding: .15rem .5rem; }
    .tag { font-size: .66rem; color: var(--muted); font-style: normal; }
    .sender { font-size: .74rem; font-weight: 600; opacity: .8; }
    .system-row { display: flex; justify-content: center; }
    .system { font-size: .74rem; color: var(--muted); background: var(--surface); border: 1px solid var(--border);
              border-radius: 99px; padding: .1rem .6rem; }
    .call-breakdown { display: flex; flex-direction: column; font-size: .74rem; opacity: .85; }
    .pick { width: 1rem; }
    .input.wide { width: 100%; box-sizing: border-box; }
    .p-foot { display: flex; align-items: center; justify-content: space-between; gap: .5rem;
              padding: .6rem 1rem; border-top: 1px solid var(--border); }
    .call-bubble { background: var(--bg); border-style: dashed; color: var(--text); }
    .call-bubble.mine { background: var(--bg); color: var(--text); border-color: var(--border); }
    .call-line { font-size: .84rem; }
    .fwd-tag { font-size: .72rem; opacity: .75; font-style: italic; }
    .msg-tools { display: flex; gap: .3rem; }
    .mini-btn { background: none; border: none; cursor: pointer; font-size: .78rem; opacity: .7; padding: 0 .15rem; color: inherit; }
    .mini-btn:hover { opacity: 1; }
    .icon-btn.recording { background: var(--danger); color: var(--on-accent); }
    .time { font-size: .68rem; opacity: .7; align-self: flex-end; }
    .rcpt { margin-left: .25rem; }
    .deleted { opacity: .7; }
    .closed, .accept-bar { padding: .75rem 1rem; border-top: 1px solid var(--border); display: flex; align-items: center; gap: .5rem; color: var(--muted); }
    .typing { padding: .2rem .3rem; color: var(--muted); font-size: .78rem; font-style: italic; }
    .composer { display: flex; align-items: center; gap: .5rem; padding: .6rem .8rem; border-top: 1px solid var(--border); }
    .composer .input { flex: 1; }
    .input { padding: .55rem .75rem; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--text); font-size: .9rem; }
    .input:focus { outline: none; box-shadow: 0 0 0 2px color-mix(in srgb, var(--brand) 25%, transparent); }
    .file-chip { display: inline-flex; align-items: center; gap: .35rem; font-size: .8rem; background: var(--bg); border: 1px solid var(--border); border-radius: 6px; padding: .2rem .5rem; }
    .file-chip button { background: none; border: none; cursor: pointer; }
    .btn { display: inline-flex; align-items: center; gap: .4rem; border: 1px solid transparent; border-radius: 7px; padding: .5rem .85rem; font-size: .88rem; cursor: pointer; }
    .btn.sm { padding: .35rem .7rem; font-size: .82rem; } .btn.xs { padding: .25rem .55rem; font-size: .78rem; }
    .btn.primary { background: var(--brand); color: var(--brand-text); }
    .btn.secondary { background: var(--bg); color: var(--text); border-color: var(--border); }
    .btn.danger { background: transparent; color: var(--danger); border-color: color-mix(in srgb, var(--danger-border) 40%, transparent); }
    .btn:disabled { opacity: .5; cursor: default; }
    .icon-btn { background: var(--bg); border: 1px solid var(--border); border-radius: 7px; width: 34px; height: 34px; cursor: pointer; }
    .placeholder { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; color: var(--muted); }
    .muted { color: var(--muted); } .muted.sm { font-size: .82rem; } .pad { padding: 1rem; }
    .toast { position: fixed; bottom: 1rem; left: 50%; transform: translateX(-50%); max-width: min(560px, 92vw); background: var(--danger-soft); color: var(--danger); border: 1px solid var(--danger-border); border-radius: 8px; padding: .6rem 1rem; z-index: 50; }
    .toast.info { background: var(--success-soft); color: var(--success); border-color: var(--success-border); }
    .overlay { position: fixed; inset: 0; z-index: 40; display: flex; align-items: center; justify-content: center; background: var(--overlay); backdrop-filter: blur(2px); }
    .panel { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; width: min(420px, 92%); max-height: 80vh; display: flex; flex-direction: column; overflow: hidden; }
    .p-head { display: flex; align-items: center; justify-content: space-between; padding: .75rem 1rem; border-bottom: 1px solid var(--border); }
    .p-title { margin: 0; font-size: var(--text-md); font-weight: 650; }
    .p-body { overflow: auto; }
    .dir-row { display: flex; align-items: center; gap: .5rem; width: 100%; text-align: left; background: none; border: none; border-bottom: 1px solid var(--border); padding: .6rem 1rem; cursor: pointer; color: var(--text); }
    .dir-row:hover { background: var(--bg); }
    @media (max-width: 720px) {
      .chat { grid-template-columns: 1fr; height: calc(100dvh - 100px); padding: .75rem; }
      /* One pane at a time on a phone: the list, or the open conversation with a back button. */
      .chat.reading .side, .chat:not(.reading) .thread-pane { display: none; }
      .back { display: inline-flex; align-items: center; justify-content: center; }
      .bubble { max-width: 88%; }
      .composer { flex-wrap: wrap; }
    }
  `],
})
export class MessagesComponent implements AfterViewChecked, OnDestroy {
  chat = inject(ChatService);
  calls = inject(CallService);
  private auth = inject(AuthService);
  private usersApi = inject(UsersService);
  private readonly i18n = inject(I18nService);
  /** Template shorthand; a method call (not a pure pipe) so a language switch re-renders in place. */
  protected readonly t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected readonly fmt = new LocaleFormat(this.i18n);
  @ViewChild('thread') threadEl?: ElementRef<HTMLElement>;

  conversations = signal<Conversation[]>([]);
  activeId = signal<string | null>(null);
  messages = signal<Message[]>([]);
  directory = signal<DirectoryUser[]>([]);
  directoryOpen = signal(false);
  error = signal<string | null>(null);
  notice = signal<string | null>(null);
  /** The conversation list failed to load — the error toast then offers a retry. */
  listFailed = signal(false);
  listLoading = signal(true);
  threadLoading = signal(false);
  directoryLoading = signal(false);
  sending = signal(false);
  groupBusy = signal(false);
  draft = '';
  /** Where focus goes back to when a dialog closes. */
  private returnFocus: HTMLElement | null = null;
  @ViewChild('dialogClose') dialogCloseEl?: ElementRef<HTMLButtonElement>;
  /** When the last "typing" ping went out, so keystrokes don't flood the hub. */
  private lastTypingPing = 0;
  file = signal<File | null>(null);
  visibility = signal<ChatVisibility>('everyone');
  mediaUrls = signal<Record<string, string>>({});
  recording = signal(false);
  forwardTarget = signal<Message | null>(null);
  membersOpen = signal(false);
  /** null = closed; 'create' = new group; 'add' = add people to the open group. */
  groupMode = signal<'create' | 'add' | null>(null);
  picked = signal<string[]>([]);
  groupTitle = '';

  readonly duration = formatDuration;

  private shouldScroll = false;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];

  readonly myId = computed(() => this.auth.user()?.id ?? '');
  readonly active = computed(() => this.conversations().find(c => c.id === this.activeId()) ?? null);
  readonly requests = computed(() => this.conversations().filter(c => c.status === 'pending' && !c.isInitiator));
  readonly threads = computed(() => this.conversations().filter(c => !(c.status === 'pending' && !c.isInitiator)));

  constructor() {
    this.chat.connect();
    this.usersApi.me().subscribe({ next: u => this.visibility.set(u.chatVisibility), error: () => {} });
    // Refresh the list whenever the server signals a change (also runs once on init).
    effect(() => { this.chat.conversationsDirty(); this.loadConversations(); });
    // Append a pushed message to the open thread. Only `incoming` is tracked: onIncoming reads
    // activeId(), and tracking that would replay the last pushed message on every conversation switch.
    effect(() => { const m = this.chat.incoming(); if (m) untracked(() => this.onIncoming(m)); });
    // A transient action error clears itself after a few seconds (list failures stay up with Retry).
    effect(onCleanup => {
      if (!this.error() || this.listFailed()) return;
      const timer = setTimeout(() => this.error.set(null), ERROR_TOAST_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  ngOnDestroy(): void {
    for (const url of Object.values(this.mediaUrls())) URL.revokeObjectURL(url);
    this.mediaRecorder?.stream?.getTracks().forEach(t => t.stop());
  }

  ngAfterViewChecked(): void {
    if (this.shouldScroll && this.threadEl) {
      this.threadEl.nativeElement.scrollTop = this.threadEl.nativeElement.scrollHeight;
      this.shouldScroll = false;
    }
  }

  presenceOf(c: Conversation): PresenceState {
    return this.chat.presence()[c.partnerId] ?? c.presence;
  }

  isMine(m: Message): boolean { return m.senderUserId === this.myId(); }

  presenceLabel(state: string): string {
    return ['online', 'idle', 'offline'].includes(state) ? this.t('admin.messages.presence.' + state) : state;
  }

  /**
   * Starts a call in this conversation — the other person for a 1:1 thread, everyone for a group. Group
   * calls opt into the per-person summary being posted back into the thread when the call ends.
   */
  startCall(c: Conversation, media: CallMedia = 'audio'): void {
    this.calls.start(c.id, c.partnerName, media, c.isGroup);
  }

  isOwner(c: Conversation): boolean {
    return !!c.participants?.some(m => m.id === this.myId() && m.isOwner);
  }

  // ---- Groups ----

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.forwardTarget()) this.closeForward();
    else if (this.groupMode()) this.closeGroupBuilder();
    else if (this.directoryOpen()) this.closeDirectory();
  }

  private rememberFocus(event?: Event): void {
    this.returnFocus = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    setTimeout(() => this.dialogCloseEl?.nativeElement.focus());
  }

  private restoreFocus(): void {
    const target = this.returnFocus;
    this.returnFocus = null;
    if (target?.isConnected) setTimeout(() => target.focus());
  }

  closeDirectory(): void { this.directoryOpen.set(false); this.restoreFocus(); }
  closeForward(): void { this.forwardTarget.set(null); this.restoreFocus(); }

  closeConversation(): void {
    this.activeId.set(null);
    this.messages.set([]);
    this.membersOpen.set(false);
  }

  retryList(): void {
    this.error.set(null);
    this.loadConversations();
  }

  openGroupBuilder(event?: Event): void {
    this.rememberFocus(event);
    this.groupTitle = '';
    this.picked.set([]);
    this.groupMode.set('create');
    this.loadDirectory();
  }

  openAddMembers(c: Conversation, event?: Event): void {
    this.rememberFocus(event);
    this.picked.set([]);
    this.groupMode.set('add');
    // Offer everyone who isn't already in the group.
    this.loadDirectory(new Set((c.participants ?? []).map(m => m.id)));
  }

  closeGroupBuilder(): void {
    this.groupMode.set(null);
    this.picked.set([]);
    this.restoreFocus();
  }

  togglePick(u: DirectoryUser): void {
    this.picked.update(list => list.includes(u.id) ? list.filter(id => id !== u.id) : [...list, u.id]);
  }

  submitGroup(): void {
    const mode = this.groupMode();
    const members = this.picked();
    if (!mode || !members.length || this.groupBusy()) return;

    if (mode === 'create') {
      const title = this.groupTitle.trim();
      if (!title) return;
      this.groupBusy.set(true);
      this.chat.createGroup(title, members).subscribe({
        next: c => { this.groupBusy.set(false); this.closeGroupBuilder(); this.loadConversations(); this.activeId.set(c.id); this.messages.set([]); },
        error: (e: HttpErrorResponse) => { this.groupBusy.set(false); this.error.set(e.error?.error ?? this.t('admin.messages.err.createGroup')); },
      });
      return;
    }

    const active = this.active();
    if (!active) return;
    this.groupBusy.set(true);
    this.chat.addMembers(active.id, members).subscribe({
      next: () => { this.groupBusy.set(false); this.closeGroupBuilder(); this.loadConversations(); },
      error: (e: HttpErrorResponse) => { this.groupBusy.set(false); this.error.set(e.error?.error ?? this.t('admin.meetings.err.add')); },
    });
  }

  removeMember(c: Conversation, m: ConversationMember): void {
    if (!confirm(this.t('admin.messages.confirmRemove', { name: m.displayName, group: c.partnerName }))) return;
    this.chat.removeMember(c.id, m.id).subscribe({
      next: () => this.loadConversations(),
      error: (e: HttpErrorResponse) => this.error.set(e.error?.error ?? this.t('admin.messages.err.remove')),
    });
  }

  leaveGroup(c: Conversation): void {
    if (!confirm(this.t('admin.messages.confirmLeave', { group: c.partnerName }))) return;
    this.chat.removeMember(c.id, this.myId()).subscribe({
      next: () => { this.activeId.set(null); this.messages.set([]); this.loadConversations(); },
      error: (e: HttpErrorResponse) => this.error.set(e.error?.error ?? this.t('admin.messages.err.leave')),
    });
  }

  renameGroup(c: Conversation): void {
    const title = prompt(this.t('admin.messages.groupName'), c.partnerName)?.trim();
    if (!title || title === c.partnerName) return;
    this.chat.renameGroup(c.id, title).subscribe({
      next: () => this.loadConversations(),
      error: (e: HttpErrorResponse) => this.error.set(e.error?.error ?? this.t('admin.messages.err.rename')),
    });
  }

  private loadDirectory(exclude?: Set<string>): void {
    this.directoryLoading.set(true);
    this.chat.directory().subscribe({
      next: d => { this.directoryLoading.set(false); this.directory.set(exclude ? d.filter(u => !exclude.has(u.id)) : d); },
      error: () => { this.directoryLoading.set(false); this.error.set(this.t('admin.messages.err.directory')); },
    });
  }

  /**
   * A call row reads from each side's point of view: the same missed call is "No answer" for the
   * caller and "Missed audio call" for the person who didn't pick up.
   */
  callIcon(c: CallSummary): string {
    if (c.outcome !== 'completed') return '📵';
    return c.media === 'video' ? '📹' : '📞';
  }

  callText(m: Message, c: CallSummary): string {
    const outgoing = this.isMine(m);
    const video = c.media === 'video';
    switch (c.outcome) {
      case 'completed': return `${this.t(video ? 'admin.messages.videoCallShort' : 'admin.messages.audioCallShort')} · ${formatDuration(c.durationSeconds)}`;
      case 'declined': return this.t(outgoing ? 'admin.messages.callDeclined' : 'admin.messages.youDeclined');
      case 'failed': return this.t('admin.messages.callFailed');
      default: return outgoing ? this.t('admin.messages.noAnswer') : this.t(video ? 'admin.messages.missedVideo' : 'admin.messages.missedAudio');
    }
  }

  private loadConversations(): void {
    this.listFailed.set(false);
    this.chat.conversations().subscribe({
      next: cs => { this.conversations.set(cs); this.listLoading.set(false); },
      error: () => { this.listLoading.set(false); this.listFailed.set(true); this.error.set(this.t('admin.moderation.err.conversations')); },
    });
  }

  openConversation(c: Conversation): void {
    if (c.id !== this.activeId()) this.messages.set([]);
    this.activeId.set(c.id);
    this.threadLoading.set(true);
    this.chat.messages(c.id).subscribe({
      next: ms => {
        // A slower response for a conversation the user has already left must not replace the thread.
        if (this.activeId() !== c.id) return;
        this.threadLoading.set(false);
        this.messages.set(ms);
        this.shouldScroll = true;
        this.ensureMediaUrls(ms);
      },
      error: () => {
        if (this.activeId() !== c.id) return;
        this.threadLoading.set(false);
        this.error.set(this.t('admin.messages.err.conversation'));
      },
    });
    if (c.unreadCount) this.chat.markRead(c.id).subscribe({ next: () => this.loadConversations(), error: () => {} });
  }

  private onIncoming(m: Message): void {
    if (m.conversationId === this.activeId()) {
      this.messages.update(list => list.some(x => x.id === m.id) ? list : [...list, m]);
      this.shouldScroll = true;
      this.ensureMediaUrls([m]);
      if (!this.isMine(m)) this.chat.markRead(m.conversationId).subscribe({ next: () => {}, error: () => {} });
    }
  }

  /**
   * "X is typing…" for the open conversation. Names come from the conversation itself — a group knows
   * its members, a 1:1 has exactly one partner — so an id we can't name is simply left out rather than
   * shown raw.
   */
  typingLabel(): string | null {
    const conversation = this.active();
    if (!conversation) return null;

    const typing = this.chat.typingUserIds(conversation.id);
    if (typing.length === 0) return null;

    const names = typing
      .map(id => conversation.isGroup
        ? conversation.participants?.find(m => m.id === id)?.displayName
        : conversation.partnerName)
      .filter((name): name is string => !!name);

    if (names.length === 0) return this.t('admin.messages.someoneTyping');
    if (names.length === 1) return this.t('admin.common.isTyping', { name: names[0] });
    return this.t('admin.messages.peopleTyping', { count: this.fmt.number(names.length) });
  }

  /**
   * Pings the hub while the user writes. Throttled: one notice every few seconds is enough to keep the
   * indicator alive, and the receiver expires it on its own if the pings stop.
   */
  onDraftChanged(): void {
    const id = this.activeId();
    if (!id) return;

    if (!this.draft.trim()) {
      this.chat.notifyTyping(id, false);
      this.lastTypingPing = 0;
      return;
    }

    const now = Date.now();
    if (now - this.lastTypingPing < 3000) return;
    this.lastTypingPing = now;
    this.chat.notifyTyping(id, true);
  }

  sendMessage(): void {
    const id = this.activeId();
    const text = this.draft.trim();
    if (!id || (!text && !this.file()) || this.sending()) return;
    this.sending.set(true);
    this.error.set(null);
    this.chat.send(id, text, this.file()).subscribe({
      next: m => {
        this.sending.set(false);
        this.draft = ''; this.file.set(null);
        // Sending ends the sentence: stop the other side's dot straight away.
        this.chat.notifyTyping(id, false);
        this.lastTypingPing = 0;
        // The user may have switched threads while this was in flight: only the open one gets it.
        if (this.activeId() !== id) return;
        this.messages.update(list => list.some(x => x.id === m.id) ? list : [...list, m]);
        this.shouldScroll = true;
        this.ensureMediaUrls([m]);
      },
      error: (e: HttpErrorResponse) => { this.sending.set(false); this.error.set(e.error?.error ?? this.t('admin.messages.err.send')); },
    });
  }

  onFile(e: Event): void { const i = e.target as HTMLInputElement; this.file.set(i.files?.[0] ?? null); i.value = ''; }
  clearFile(): void { this.file.set(null); }

  accept(c: Conversation): void { this.act(this.chat.accept(c.id), c.id); }
  decline(c: Conversation): void { this.act(this.chat.decline(c.id)); }
  block(c: Conversation): void {
    if (!confirm(this.t('admin.messages.confirmBlock', { name: c.partnerName }))) return;
    this.act(this.chat.block(c.id));
  }
  reportSpam(c: Conversation): void {
    if (!confirm(this.t('admin.messages.confirmSpam', { name: c.partnerName }))) return;
    this.act(this.chat.reportSpam(c.id));
  }

  private act(obs: Observable<void>, openAfter: string | null = null): void {
    this.error.set(null);
    obs.subscribe({
      next: () => { this.loadConversations(); if (openAfter) this.activeId.set(openAfter); },
      error: (e: HttpErrorResponse) => this.error.set(e.error?.error ?? this.t('admin.messages.err.action')),
    });
  }

  openDirectory(event?: Event): void {
    this.rememberFocus(event);
    this.directoryOpen.set(true);
    this.loadDirectory();
  }

  startChat(u: DirectoryUser): void {
    this.directoryOpen.set(false);
    this.returnFocus = null;
    this.error.set(null);
    this.chat.start(u.id).subscribe({
      next: c => { this.loadConversations(); this.activeId.set(c.id); this.messages.set([]); },
      error: (e: HttpErrorResponse) => this.error.set(e.error?.error ?? this.t('admin.messages.err.start')),
    });
  }

  downloadAttachment(m: Message): void {
    if (!m.attachment) return;
    this.chat.downloadAttachment(m.id).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = m.attachment!.fileName; a.click();
        URL.revokeObjectURL(url);
      },
      error: () => this.error.set(this.t('admin.messages.err.download')),
    });
  }

  setVisibility(v: ChatVisibility): void {
    if (this.visibility() === v) return;
    this.usersApi.updateChatVisibility(v).subscribe({
      next: () => this.visibility.set(v),
      error: () => this.error.set(this.t('admin.messages.err.visibility')),
    });
  }

  isImage(a: Attachment): boolean { return a.contentType.startsWith('image/'); }
  isAudio(a: Attachment): boolean { return a.contentType.startsWith('audio/'); }
  isVideo(a: Attachment): boolean { return a.contentType.startsWith('video/'); }

  mediaUrl(m: Message): string | null {
    return m.attachment ? this.mediaUrls()[m.id] ?? null : null;
  }

  private ensureMediaUrls(list: Message[]): void {
    for (const m of list) {
      if (!m.attachment || m.deleted || this.mediaUrls()[m.id]) continue;
      if (!this.isImage(m.attachment) && !this.isAudio(m.attachment) && !this.isVideo(m.attachment)) continue;
      this.chat.downloadAttachment(m.id).subscribe({
        next: blob => {
          const url = URL.createObjectURL(blob);
          this.mediaUrls.update(map => ({ ...map, [m.id]: url }));
        },
        error: () => {},
      });
    }
  }

  async toggleVoice(): Promise<void> {
    if (this.recording()) { this.mediaRecorder?.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      this.recordedChunks = [];
      recorder.ondataavailable = e => { if (e.data.size) this.recordedChunks.push(e.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(this.recordedChunks, { type: recorder.mimeType || 'audio/webm' });
        const file = new File([blob], `voice-${Date.now()}.webm`, { type: blob.type });
        this.recording.set(false);
        this.sendVoice(file);
      };
      this.mediaRecorder = recorder;
      recorder.start();
      this.recording.set(true);
    } catch {
      this.error.set(this.t('admin.messages.err.mic'));
    }
  }

  private sendVoice(file: File): void {
    const id = this.activeId();
    if (!id || this.sending()) return;
    this.sending.set(true);
    this.error.set(null);
    this.chat.send(id, '', file).subscribe({
      next: m => {
        this.sending.set(false);
        if (this.activeId() !== id) return;
        this.messages.update(list => list.some(x => x.id === m.id) ? list : [...list, m]);
        this.shouldScroll = true;
        this.ensureMediaUrls([m]);
      },
      error: (e: HttpErrorResponse) => { this.sending.set(false); this.error.set(e.error?.error ?? this.t('admin.messages.err.voice')); },
    });
  }

  openForward(m: Message, event?: Event): void {
    this.rememberFocus(event);
    this.forwardTarget.set(m);
  }

  forwardTo(c: Conversation): void {
    const m = this.forwardTarget();
    if (!m) return;
    this.closeForward();
    this.chat.forward(m.id, c.id).subscribe({
      next: () => {
        this.notice.set(this.t('admin.messages.forwardedTo', { name: c.partnerName }));
        setTimeout(() => this.notice.set(null), 3000);
        if (c.id === this.activeId()) this.openConversation(c);
      },
      error: (e: HttpErrorResponse) => this.error.set(e.error?.error ?? this.t('admin.messages.err.forward')),
    });
  }

  shareAttachment(m: Message): void {
    this.chat.createShareLink(m.id).subscribe({
      next: link => {
        const url = this.chat.shareLinkUrl(link.token);
        navigator.clipboard?.writeText(url).catch(() => {});
        this.notice.set(this.t('admin.messages.shareCopied', { date: this.fmt.date(link.expiresAt, 'date') }));
        setTimeout(() => this.notice.set(null), 4000);
      },
      error: (e: HttpErrorResponse) => this.error.set(e.error?.error ?? this.t('admin.messages.err.share')),
    });
  }
}
