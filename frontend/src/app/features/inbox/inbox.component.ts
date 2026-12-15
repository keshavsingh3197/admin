import {
  ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { interval } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { ChatService } from '../../core/services/chat.service';
import { ContactInboxService } from '../../core/services/contact.service';
import { VisitorChatService } from '../../core/services/visitor-chat.service';
import { I18nService } from '../../core/services/i18n.service';

/** How often the tab counts refresh while the page is open, in milliseconds. */
const COUNT_POLL_MS = 20_000;

interface InboxTab {
  path: string;
  /** Translation key of the tab label. */
  label: string;
  icon: string;
  /** Undefined means everyone signed in; otherwise the role required to see the tab. */
  adminOnly?: boolean;
  count: () => number;
  /** Translation key of the tab tooltip. */
  hint: string;
}

/**
 * Everything anyone said to you, in one place.
 *
 * Team chat, visitor chat and the contact form were three separate pages with the same shape — a list,
 * a thread, a reply box — which meant three places to check and three unread counts to hold in your
 * head. This is the shell around them: it owns the tabs and the counts, and each tab is still its own
 * component, because a team chat with calls and attachments and a contact form you answer by email are
 * genuinely different underneath.
 *
 * Tabs you have no business seeing aren't rendered: the contact inbox holds strangers' personal data
 * and stays Admin-only, exactly as its API does.
 */
@Component({
  selector: 'app-inbox',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    <div class="inbox">
      <nav class="sources" [attr.aria-label]="t('admin.inbox.sources')">
        @for (tab of visibleTabs(); track tab.path) {
          <a class="source" [routerLink]="tab.path" routerLinkActive="on" ariaCurrentWhenActive="page"
             [title]="t(tab.hint)">
            <span class="ico" aria-hidden="true">{{ tab.icon }}</span>
            <span class="label">{{ t(tab.label) }}</span>
            @if (tab.count() > 0) {
              <span class="badge" aria-hidden="true">{{ tab.count() > 99 ? '99+' : tab.count() }}</span>
              <span class="sr-only">{{ t('admin.inbox.waitingSr', { count: tab.count() }) }}</span>
            }
          </a>
        }
      </nav>

      <router-outlet />
    </div>
  `,
  styles: [`
    .inbox { display: block; }
    /* A segmented switch, not folder tabs: each tab body is a full page of its own underneath. */
    .sources { display: flex; gap: var(--space-1); flex-wrap: wrap; align-items: center;
      padding: var(--space-5) var(--space-5) var(--space-3); border-bottom: 1px solid var(--border); }
    .source { display: inline-flex; align-items: center; gap: .45rem; text-decoration: none; min-height: 2.25rem;
      border: 1px solid var(--border); border-radius: var(--radius-pill); padding: .35rem .85rem;
      color: var(--muted); background: var(--surface); font-size: var(--text-sm); font-weight: 500;
      white-space: nowrap; transition: background var(--transition-fast), color var(--transition-fast); }
    .source:hover { color: var(--text); background: var(--surface-2); }
    .source:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .source.on { background: var(--brand); color: var(--brand-text); border-color: transparent; font-weight: 600; }
    .badge { min-width: 1.25rem; justify-content: center; background: var(--danger); color: var(--on-accent);
      padding: 0 .4rem; font-weight: 700; font-variant-numeric: tabular-nums; }
    .source.on .badge { background: var(--brand-text); color: var(--brand); }
    /* On a phone the pills scroll sideways in one row instead of stacking into a wall of buttons. */
    @media (max-width: 560px) {
      .sources { flex-wrap: nowrap; overflow-x: auto; padding-inline: var(--space-3); scrollbar-width: none; }
    }
  `],
})
export class InboxComponent implements OnInit {
  private auth = inject(AuthService);
  private chat = inject(ChatService);
  private contact = inject(ContactInboxService);
  private visitors = inject(VisitorChatService);
  private destroyRef = inject(DestroyRef);
  private readonly i18n = inject(I18nService);
  /** Template shorthand; a method call (not a pure pipe) so a language switch re-renders in place. */
  protected readonly t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);

  private readonly teamUnread = signal(0);
  private readonly visitorWaiting = signal(0);
  private readonly contactUnread = signal(0);

  private readonly tabs: InboxTab[] = [
    {
      path: 'team', label: 'admin.inbox.tab.team', icon: '💬',
      count: () => this.teamUnread(),
      hint: 'admin.inbox.tab.team.hint',
    },
    {
      path: 'visitors', label: 'admin.inbox.tab.visitors', icon: '🙋',
      count: () => this.visitorWaiting(),
      hint: 'admin.inbox.tab.visitors.hint',
    },
    {
      path: 'contact', label: 'admin.inbox.tab.contact', icon: '✉️', adminOnly: true,
      count: () => this.contactUnread(),
      hint: 'admin.inbox.tab.contact.hint',
    },
    {
      path: 'moderation', label: 'admin.inbox.tab.moderation', icon: '🛡️', adminOnly: true,
      count: () => 0,
      hint: 'admin.inbox.tab.moderation.hint',
    },
  ];

  readonly visibleTabs = computed(() => this.tabs.filter(t => !t.adminOnly || this.auth.hasRole('Admin')));

  ngOnInit(): void {
    this.refreshCounts();
    interval(COUNT_POLL_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.refreshCounts());
  }

  /** Counts come from each source's own summary — cheap calls, and none of them block the page. */
  private refreshCounts(): void {
    this.chat.conversations({ silent: true }).subscribe({
      next: list => this.teamUnread.set(list.reduce((total, c) => total + (c.unreadCount ?? 0), 0)),
      error: () => {},
    });

    this.visitors.summary({ silent: true }).subscribe({
      next: s => this.visitorWaiting.set(s.waiting),
      error: () => {},
    });

    if (this.auth.hasRole('Admin')) {
      this.contact.summary({ silent: true }).subscribe({
        next: s => this.contactUnread.set(s.unread),
        error: () => {},
      });
    }
  }
}
