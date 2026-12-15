import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { I18nService } from '../../core/services/i18n.service';
import { RbacService } from '../../core/services/rbac.service';
import { AccountRequestsService } from '../../core/services/account-requests.service';
import { ContactInboxService } from '../../core/services/contact.service';
import { VisitorChatService } from '../../core/services/visitor-chat.service';
import { ChatService } from '../../core/services/chat.service';
import { HealthService } from '../../core/services/health.service';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { NAV_GROUPS, NavLink } from '../../core/models/navigation';

/** Every nav link, flattened once — the dashboard gates its cards on the same declarations. */
const NAV_LINKS: NavLink[] = NAV_GROUPS.flatMap(g => g.links);

/** One at-a-glance number on the launcher, linking to the page it summarises. */
interface QuickStat {
  key: string;
  icon: string;
  labelKey: string;
  fallback: string;
  link: string;
  value: string | number;
  tone: 'ok' | 'warn' | 'danger' | 'neutral';
}

/**
 * The launcher: the home of the identity provider. Signed in once here, every linked app is
 * reachable without a second login (external links open the sibling *.keshavsingh.in sites,
 * which silently pick up the shared SSO session).
 *
 * <para>Every card and stat tile is shown only when this identity can open its target page, using
 * the same rule the shell's sidebar applies to {@link NAV_GROUPS}. That is presentation only — the
 * route guards and the API remain the decision.</para>
 */
@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, TranslatePipe],
  template: `
    <div class="dashboard">
      <h1>{{ (firstName() ? i18n.t('admin.dashboard.welcomeNamed', { name: firstName() }) : i18n.t('admin.dashboard.welcome')) }} <span aria-hidden="true">👋</span></h1>
      <p class="subtitle">{{ 'admin.dashboard.subtitle' | t }}</p>

      @if (stats().length > 0) {
        <section class="stats" [attr.aria-label]="text('admin.dashboard.stats', 'At a glance')">
          @for (s of stats(); track s.key) {
            <a class="stat card" [routerLink]="s.link">
              <span class="stat-icon" aria-hidden="true">{{ s.icon }}</span>
              <span class="stat-body">
                <span [class]="'stat-value status ' + s.tone">{{ s.value }}</span>
                <span class="stat-label">{{ text(s.labelKey, s.fallback) }}</span>
              </span>
            </a>
          }
        </section>
      }

      <div class="cards">
        @if (canOpen('/analytics')) {
          <a class="card" routerLink="/analytics">
            <span class="card-icon" aria-hidden="true">📊</span>
            <h2>{{ 'admin.nav.analytics' | t }}</h2>
            <p>{{ 'admin.dashboard.analytics.desc' | t }}</p>
          </a>
        }

        @if (canOpen('/notes')) {
          <a class="card" routerLink="/notes">
            <span class="card-icon" aria-hidden="true">📝</span>
            <h2>{{ 'admin.nav.notes' | t }}</h2>
            <p>{{ 'admin.dashboard.notes.desc' | t }}</p>
          </a>
        }

        @if (canOpen('/inbox')) {
          <a class="card" routerLink="/inbox">
            <span class="card-icon" aria-hidden="true">💬</span>
            <h2>{{ 'admin.nav.inbox' | t }}</h2>
            <p>{{ 'admin.dashboard.inbox.desc' | t }}</p>
          </a>
        }

        @if (canOpen('/files')) {
          <a class="card" routerLink="/files">
            <span class="card-icon" aria-hidden="true">🗂️</span>
            <h2>{{ 'admin.dashboard.documents' | t }}</h2>
            <p>{{ 'admin.dashboard.documents.desc' | t }}</p>
          </a>
        }

        @if (canOpen('/finance')) {
          <a class="card" routerLink="/finance">
            <span class="card-icon" aria-hidden="true">💰</span>
            <h2>{{ 'admin.nav.finance' | t }}</h2>
            <p>{{ 'admin.dashboard.finance.desc' | t }}</p>
          </a>
        }

        @if (blogAdminUrl()) {
          <a class="card" [href]="blogAdminUrl()" target="_blank" rel="noopener">
            <span class="card-icon" aria-hidden="true">✍️</span>
            <h2>{{ 'admin.dashboard.blogAdmin' | t }}</h2>
            <p>{{ 'admin.dashboard.blogAdmin.desc' | t }}</p>
          </a>
        }

        @if (blogUrl()) {
          <a class="card" [href]="blogUrl()" target="_blank" rel="noopener">
            <span class="card-icon" aria-hidden="true">🌐</span>
            <h2>{{ 'admin.dashboard.blog' | t }}</h2>
            <p>{{ 'admin.dashboard.blog.desc' | t }}</p>
          </a>
        }
      </div>
    </div>
  `,
  styles: [`
    .dashboard { padding: 2rem; }
    .subtitle { margin-bottom: 2rem; }
    .stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
      gap: 1rem; margin-bottom: 2rem; }
    .stat { display: flex; align-items: center; gap: .85rem; text-decoration: none; color: inherit;
      transition: box-shadow var(--transition-fast); }
    .stat:hover, .stat:focus-visible { box-shadow: var(--shadow-md); }
    .stat-icon { font-size: 1.6rem; }
    .stat-body { display: grid; gap: .2rem; min-width: 0; }
    .stat-value { justify-self: start; font-size: var(--text-md); }
    .stat-label { color: var(--muted); font-size: var(--text-sm); }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 1.5rem; }
    .cards .card {
      display: flex; flex-direction: column; align-items: center;
      padding: 2rem; text-decoration: none; color: inherit;
      transition: box-shadow var(--transition-fast);
    }
    .cards .card:hover, .cards .card:focus-visible { box-shadow: var(--shadow-md); }
    .card-icon { font-size: 2.5rem; margin-bottom: 0.75rem; }
    h2 { margin: 0 0 0.5rem; }
    .cards p { margin: 0; color: var(--muted); font-size: 0.9rem; text-align: center; }
  `]
})
export class DashboardComponent implements OnInit {
  private auth = inject(AuthService);
  private config = inject(ConfigService);
  private rbac = inject(RbacService);
  private accountRequests = inject(AccountRequestsService);
  private contact = inject(ContactInboxService);
  private visitors = inject(VisitorChatService);
  private chat = inject(ChatService);
  private health = inject(HealthService);
  private destroyRef = inject(DestroyRef);
  protected readonly i18n = inject(I18nService);

  // Launcher targets come from the IdP's central config (GET /api/config), not a hard-coded env.
  readonly blogUrl = computed(() => this.config.config()?.blogUrl ?? '');
  readonly blogAdminUrl = computed(() => this.config.config()?.blogAdminUrl ?? '');

  /** This identity's `page.*` grants. Empty until loaded, so a non-Admin sees no gated card early. */
  private readonly pagePermissions = signal<string[]>([]);

  // Each tile's value; null hides it (not loaded yet, not permitted, or its call failed).
  private readonly pendingRequests = signal<number | null>(null);
  private readonly contactUnread = signal<number | null>(null);
  private readonly visitorsWaiting = signal<number | null>(null);
  private readonly teamUnread = signal<number | null>(null);
  private readonly ecosystem = signal<{ text: string; tone: QuickStat['tone'] } | null>(null);

  readonly stats = computed<QuickStat[]>(() => {
    const out: QuickStat[] = [];
    const team = this.teamUnread();
    if (team !== null && this.canOpen('/inbox')) {
      out.push({ key: 'team', icon: '💬', labelKey: 'admin.dashboard.stat.teamUnread', fallback: 'Unread team messages',
        link: '/inbox/team', value: team, tone: team > 0 ? 'warn' : 'neutral' });
    }
    const waiting = this.visitorsWaiting();
    if (waiting !== null && this.canOpen('/inbox')) {
      out.push({ key: 'visitors', icon: '🙋', labelKey: 'admin.dashboard.stat.visitorsWaiting', fallback: 'Visitors waiting',
        link: '/inbox/visitors', value: waiting, tone: waiting > 0 ? 'warn' : 'neutral' });
    }
    const contact = this.contactUnread();
    if (contact !== null && this.isAdmin()) {
      out.push({ key: 'contact', icon: '✉️', labelKey: 'admin.dashboard.stat.contactUnread', fallback: 'Unread contact messages',
        link: '/inbox/contact', value: contact, tone: contact > 0 ? 'warn' : 'neutral' });
    }
    const pending = this.pendingRequests();
    if (pending !== null && this.canOpen('/account-requests')) {
      out.push({ key: 'requests', icon: '🙋', labelKey: 'admin.dashboard.stat.pendingRequests', fallback: 'Pending account requests',
        link: '/account-requests', value: pending, tone: pending > 0 ? 'warn' : 'neutral' });
    }
    const eco = this.ecosystem();
    if (eco !== null && this.canOpen('/health')) {
      out.push({ key: 'status', icon: '❤️', labelKey: 'admin.dashboard.stat.ecosystem', fallback: 'Ecosystem status',
        link: '/health', value: eco.text, tone: eco.tone });
    }
    return out;
  });

  constructor() {
    // Re-evaluated when the signed-in identity changes. A failed fetch leaves no grants: fail closed.
    // Only `isAuthenticated` is tracked: the request runs untracked so signals read while it is
    // sent (e.g. the access token in the interceptor) don't re-fetch on every token rotation.
    effect(() => {
      if (!this.auth.isAuthenticated()) { this.pagePermissions.set([]); return; }
      untracked(() => this.rbac.me().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: access => { this.pagePermissions.set(access.adminPermissions ?? []); this.loadStats(); },
        error: () => { this.pagePermissions.set([]); this.loadStats(); },
      }));
    });
  }

  ngOnInit(): void {
    if (!this.config.config()) this.config.load().subscribe({ error: () => { /* links stay hidden */ } });
  }

  firstName(): string {
    return this.auth.user()?.displayName?.split(' ')[0] ?? '';
  }

  isAdmin(): boolean {
    return this.auth.hasRole('Admin');
  }

  /**
   * Whether this identity can open the page at `path` — the same rule `App.visibleGroups` applies to
   * the sidebar, read from the one nav declaration. A path that is not in the nav is treated as
   * Admin-only (deny by default).
   */
  canOpen(path: string): boolean {
    if (this.isAdmin()) return true;
    const link = NAV_LINKS.find(l => l.path === path);
    if (!link || link.adminOnly) return false;
    return !link.permissionKey || this.pagePermissions().includes(link.permissionKey);
  }

  /** A translated string, or the compiled-in English while the key is missing from the catalogue. */
  text(key: string, fallback: string): string {
    const t = this.i18n.t(key);
    return t === key ? fallback : t;
  }

  /**
   * Each summary is fetched once, silently, and only when its page is reachable. A failure hides
   * that tile alone — the launcher never waits on or breaks for a count.
   */
  private loadStats(): void {
    if (this.canOpen('/inbox')) {
      this.chat.conversations({ silent: true }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: list => this.teamUnread.set(list.reduce((total, c) => total + (c.unreadCount ?? 0), 0)),
        error: () => this.teamUnread.set(null),
      });
      this.visitors.summary({ silent: true }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: s => this.visitorsWaiting.set(s.waiting),
        error: () => this.visitorsWaiting.set(null),
      });
    }
    if (this.isAdmin()) {
      this.contact.summary({ silent: true }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: s => this.contactUnread.set(s.unread),
        error: () => this.contactUnread.set(null),
      });
    }
    if (this.canOpen('/account-requests')) {
      this.accountRequests.summary({ silent: true }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: s => this.pendingRequests.set(s.pending),
        error: () => this.pendingRequests.set(null),
      });
    }
    if (this.canOpen('/health')) {
      this.health.ecosystemStatus(false, { silent: true }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: r => this.ecosystem.set({
          text: `${r.healthyCount}/${r.totalCount}`,
          tone: r.overallStatus === 'operational' ? 'ok' : r.overallStatus === 'degraded' ? 'warn' : 'danger',
        }),
        error: () => this.ecosystem.set(null),
      });
    }
  }
}
